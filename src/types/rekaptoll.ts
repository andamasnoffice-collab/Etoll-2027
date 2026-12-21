export type ThemeMode = 'light' | 'dark';

export type ActiveTab =
  | 'dashboard'
  | 'transactions'
  | 'monthly_recap'
  | 'master_data'
  | 'telegram'
  | 'backup_restore';

export type SpjSortOption =
  | 'total-desc'
  | 'total-asc'
  | 'name-asc'
  | 'nopol-asc'
  | 'card-asc'
  | 'master-order';

export interface DriverSummaryItem {
  key: string;
  label: string;
  nopolMasked: string;
  maskedCard: string;
  bank: string;
  total: number;
  count: number;
}

export interface BankSummaryItem {
  bank: string;
  label: string;
  total: number;
  count: number;
}

export interface DailySummaryItem {
  total: number;
  count: number;
}

export interface MonthlySummary {
  monthKey: string;
  openingBalance: number;
  depositTotal: number;
  spendingTotal: number;
  closingBalance: number;
  transactionCount: number;
  activeDriverCount: number;
  bankTotals: Record<string, BankSummaryItem>;
  dailyTotals: Record<string, DailySummaryItem>;
  driverSummaries: DriverSummaryItem[];
  updatedAt?: unknown;
}

export interface PublicTransaction {
  id: string;
  monthKey: string;
  date: string;
  driverLabel: string;
  maskedCard: string;
  invoiceMasked: string;
  bank: string;
  amount: number;
  source: string;
  updatedAt?: unknown;
}

export interface Transaction {
  id: string;
  monthKey: string;
  date: string;
  etollNumber: string;
  maskedCard: string;
  merchant: string;
  amount: number;
  invoiceNumber: string;
  bank: string;
  source: string;
  gdriveUrl: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CardRecord {
  id: string;
  number: string;
  label: string;
  nopol: string;
  bank: string;
  nfcUid: string;
  updatedAt?: unknown;
}

export interface MasterDriver {
  id: string;
  name: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MasterVehicle {
  id: string;
  plate: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DepositEntry {
  id: string;
  monthKey: string;
  date: string;
  amount: number;
  proofUrl: string;
  proofName: string;
  isOpening: boolean;
  note: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SpjProfile {
  institutionName: string;
  companyName: string;
  unitOffice: string;
  ministry: string;
  division: string;
  city: string;
  ta: string;
  buktiNo: string;
  spbyNo: string;
  spbyDate: string;
  mak: string;
  applicantTitle: string;
  applicantName: string;
  applicantNip: string;
  kasubditTitle: string;
  kasubditName: string;
  kasubditNip: string;
  ppkTitle: string;
  ppkName: string;
  ppkNip: string;
  bppTitle: string;
  bppName: string;
  bppNip: string;
  updatedAt?: unknown;
}

export interface TelegramEvent {
  id: string;
  eventType: string;
  summary: string;
  status: 'sent' | 'received' | 'error' | 'info';
  createdAt?: unknown;
}

export interface TelegramStatus {
  tokenConfigured: boolean;
  webhookSecretConfigured: boolean;
  adminChatConfigured: boolean;
  webhookUrl: string;
  botUsername: string | null;
  eventsCount: number;
}

export interface ServerTelegramEvent {
  id: string;
  eventType: string;
  summary: string;
  status: 'sent' | 'received' | 'error' | 'info';
  timestamp: string;
}

export const DEFAULT_SPJ_PROFILE: SpjProfile = {
  institutionName: 'Universitas Sebelas Maret',
  companyName: 'UNIVERSITAS SEBELAS MARET',
  unitOffice: 'Kantor Pusat UNS',
  ministry: 'KEMENTERIAN PENDIDIKAN TINGGI, SAINS, DAN TEKNOLOGI',
  division: 'Kantor Pusat Universitas Sebelas Maret',
  city: 'Surakarta',
  ta: String(new Date().getFullYear()),
  buktiNo: '',
  spbyNo: `/${new Date().getFullYear()}`,
  spbyDate: '',
  mak: '',
  applicantTitle: 'Penanggungjawab Pengemudi',
  applicantName: 'Anda Mas Nurhidayanto',
  applicantNip: '1990090620160801',
  kasubditTitle: 'Kasubdit RT, TU dan Logistik',
  kasubditName: 'Widyo Agung Nugroho. S.Kom.',
  kasubditNip: '198110212008121001',
  ppkTitle: 'Pejabat Pembuat Komitmen',
  ppkName: 'Marsilia Dika Pramesti S.E.',
  ppkNip: '198608222008122001',
  bppTitle: 'Bendahara Pengeluaran Pembantu',
  bppName: 'Rita Hindrawati, S.S.',
  bppNip: '198203102009102001',
};

export const BOOTSTRAPPED_ADMIN_EMAIL = 'andamasnoffice@gmail.com';
