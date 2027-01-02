import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const worker = readFileSync('public/rekaptoll-firestore-worker.js', 'utf8');
const rules = readFileSync('firestore.rules', 'utf8');

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `Missing section: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `Missing section end: ${end}`);
  return source.slice(from, to);
}

// Google Drive upload must not send a request without its shared secret.
const driveUpload = section(worker, 'async function uploadInvoiceToGDriveWebhook', '// ---------- Gemini OCR ----------');
assert.match(driveUpload, /const webhookSecret = String\(env\.GDRIVE_WEBHOOK_SECRET \|\| ''\)\.trim\(\)/);
assert.match(driveUpload, /if \(!webhookSecret\)/);
assert.match(driveUpload, /webhookSecret,/);

// Webhook must fail closed unless the secret is configured and matches.
assert.match(worker, /if\s*\(!webhookSecret\)[\s\S]{0,180}status:\s*503/);
assert.match(worker, /timingSafeEqual\(headerSecret, webhookSecret\)/);
assert.match(worker, /Number\.isSafeInteger\(update\.update_id\)/);

// Bot identity gate must reject requests when the allow-list is absent or invalid.
assert.match(worker, /TELEGRAM_ALLOWED_USER_ID/);
assert.match(worker, /Number\.isSafeInteger/);
assert.match(worker, /from\.id/);

// Transaction idempotency: invoice index and transaction writes require non-existence.
const saveFlow = section(worker, 'async function processFinalSave', '// Rebuild saldo berantai');
assert.equal((saveFlow.match(/currentDocument:\s*\{\s*exists:\s*false\s*\}/g) || []).length, 2);
assert.match(saveFlow, /invoiceIndex/);
assert.match(saveFlow, /publicTransactions/);

// Firestore is default-deny and bot worker requires an explicit admin registry record.
assert.match(rules, /allow read, write: if false/);
assert.match(rules, /request\.auth\.uid == 'rekaptoll-telegram-worker'/);
assert.match(rules, /exists\(\/databases\/\$\(database\)\/documents\/admins\/\$\(request\.auth\.uid\)\)/);

console.log('Worker security invariants: PASS');

const accessGate = section(worker, 'async function handleTelegramUpdateSafe', 'async function handleTelegramUpdate(');
assert.match(accessGate, /const allowedUserId = String\(env\.TELEGRAM_ALLOWED_USER_ID \|\| ''\)\.trim\(\)/);
assert.match(accessGate, /if \(!allowedUserId \|\| !\/\^\\d\+\$\/\.test\(allowedUserId\)\)/);
assert.match(accessGate, /update\.callback_query\?\.from\?\.id/);
assert.match(accessGate, /update\.message\?\.from\?\.id/);
assert.match(accessGate, /update\.edited_message\?\.from\?\.id/);
assert.match(accessGate, /String\(senderId\) !== allowedUserId/);

// Input bounds and date/amount checks must happen before transaction commit.
assert.match(worker, /const maxBodyBytes = 1024 \* 1024/);
assert.match(worker, /if \(!isCalendarDate\(date\)\)/);
assert.match(worker, /!Number\.isSafeInteger\(amount\) \|\| amount <= 0/);

console.log('Telegram sender authorization and payload validation: PASS');

const lockFlow = section(worker, 'async function acquirePendingSessionSaveLock', 'async function savePendingSession');
assert.match(lockFlow, /currentDocument:\s*\{\s*updateTime:\s*current\.updateTime\s*\}/);
assert.match(lockFlow, /if \(current\.data\.isSaving === true\)/);
assert.match(lockFlow, /isSaving:\s*true/);
assert.match(lockFlow, /async function releasePendingSessionSaveLock/);
assert.match(lockFlow, /isSaving:\s*false/);

const callbackFlow = section(worker, 'async function handleCallbackQuery', 'async function handlePendingEditInput');
assert.match(callbackFlow, /acquirePendingSessionSaveLock\(env, chatId\)/);
assert.match(callbackFlow, /releasePendingSessionSaveLock\(env, chatId\)/);
assert.match(callbackFlow, /session\.isSaving === true && data !== 'confirm_save'/);

console.log('Atomic Firestore session lock and concurrent-edit guards: PASS');

// Monthly summary rebuild must normalize the month key and avoid LIST on summaries.
const summaryFlow = section(worker, 'async function recalculateMonthSummary', 'async function recalculateSingleMonthSummary');
assert.match(summaryFlow, /String\(monthKey \?\? ''\)\.trim\(\)/);
assert.match(summaryFlow, /0\[1-9\]\|1\[0-2\]/);
assert.doesNotMatch(summaryFlow, /fsListCollection\(env,\s*'monthlySummaries'/);
assert.match(summaryFlow, /fsGetDoc\(env,\s*'monthlySummaries'/);
console.log('Monthly summary month-key and bounded reads: PASS');
