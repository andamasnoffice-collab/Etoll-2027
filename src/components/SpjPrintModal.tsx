import React from 'react';
import { Printer, Receipt, X } from 'lucide-react';
import type { CardRecord, SpjProfile, SpjSortOption, Transaction } from '../types/rekaptoll';
import {
  formatCardNumber,
  formatDateIndo,
  formatNumberOnly,
  getGoogleDriveDirectImageUrl,
  getMonthLabelIndo,
  terbilangRupiah,
} from '../utils/formatters';

interface SpjPrintModalProps {
  spjProfile: SpjProfile;
  selectedMonth: string;
  transactions: Transaction[];
  cards: CardRecord[];
  spjSortBy: SpjSortOption;
  onChangeSort: (sort: SpjSortOption) => void;
  onClose: () => void;
}

type DocView = 'ALL' | 'REKAP' | 'KUITANSI' | 'SPBY' | 'INVOICES';

export function SpjPrintModal({
  spjProfile,
  selectedMonth,
  transactions,
  cards,
  spjSortBy,
  onChangeSort,
  onClose,
}: SpjPrintModalProps) {
  const [selectedDocView, setSelectedDocView] = React.useState<DocView>('ALL');
  const [invoicesPerPage, setInvoicesPerPage] = React.useState<4 | 6>(4);

  const monthLabel = getMonthLabelIndo(selectedMonth);

  const displayList = React.useMemo(() => {
    const map = new Map<
      string,
      {
        originalIdx: number;
        name: string;
        nopol: string;
        number: string;
        cleanDigits: string;
        total: number;
        txCount: number;
      }
    >();

    cards.forEach((card, originalIdx) => {
      const formatted = formatCardNumber(card.number);
      const cleanDigits = formatted.replace(/\D/g, '');
      if (!cleanDigits) return;
      map.set(cleanDigits, {
        originalIdx,
        name: card.label || 'Belum dipasangkan',
        nopol: card.nopol || 'Belum dipasangkan',
        number: formatted,
        cleanDigits,
        total: 0,
        txCount: 0,
      });
    });

    transactions.forEach((tx) => {
      const cleanDigits = tx.etollNumber.replace(/\D/g, '');
      if (!cleanDigits) return;
      if (!map.has(cleanDigits)) {
        map.set(cleanDigits, {
          originalIdx: 9999,
          name: tx.merchant || 'Belum dipasangkan',
          nopol: 'Belum dipasangkan',
          number: formatCardNumber(cleanDigits),
          cleanDigits,
          total: 0,
          txCount: 0,
        });
      }
      const entry = map.get(cleanDigits)!;
      entry.total += Number(tx.amount || 0);
      entry.txCount += 1;
    });

    const items = Array.from(map.values()).filter((item) => item.total > 0);
    items.sort((a, b) => {
      if (spjSortBy === 'total-desc') return b.total - a.total;
      if (spjSortBy === 'total-asc') return a.total - b.total;
      if (spjSortBy === 'name-asc') return a.name.localeCompare(b.name, 'id');
      if (spjSortBy === 'nopol-asc') return a.nopol.localeCompare(b.nopol, 'id');
      if (spjSortBy === 'card-asc') return a.cleanDigits.localeCompare(b.cleanDigits);
      return a.originalIdx - b.originalIdx;
    });
    return items;
  }, [cards, transactions, spjSortBy]);

  const totalAmount = displayList.reduce((s, item) => s + item.total, 0);

  const orderedInvoices = React.useMemo(() => {
    const list: Array<{
      rekapNo: number;
      etollNumber: string;
      invoiceNumber: string;
      date: string;
      amount: number;
      gdriveUrl: string;
    }> = [];
    displayList.forEach((driver, idx) => {
      const driverTxs = transactions
        .filter((t) => t.etollNumber.replace(/\D/g, '') === driver.cleanDigits)
        .sort((a, b) => a.date.localeCompare(b.date));
      driverTxs.forEach((tx) => {
        list.push({
          rekapNo: idx + 1,
          etollNumber: driver.number,
          invoiceNumber: tx.invoiceNumber || tx.id,
          date: tx.date,
          amount: Number(tx.amount || 0),
          gdriveUrl: tx.gdriveUrl || '',
        });
      });
    });
    return list;
  }, [displayList, transactions]);

  const invoicePages = React.useMemo(() => {
    const pages: typeof orderedInvoices[] = [];
    for (let i = 0; i < orderedInvoices.length; i += invoicesPerPage) {
      pages.push(orderedInvoices.slice(i, i + invoicesPerPage));
    }
    return pages;
  }, [orderedInvoices, invoicesPerPage]);

  const totalPages = 3 + invoicePages.length;

  // Tunggu seluruh gambar struk selesai dimuat sebelum membuka dialog cetak.
  // Ini mencegah lampiran kosong ketika pengguna langsung menekan Cetak/PDF.
  const handlePrint = async () => {
    const images = Array.from(
      document.querySelectorAll<HTMLImageElement>('.print-container img.receipt-hd-img')
    );
    await Promise.all(
      images.map((img) => {
        if (img.complete) return Promise.resolve();
        return new Promise<void>((resolve) => {
          const finish = () => resolve();
          img.addEventListener('load', finish, { once: true });
          img.addEventListener('error', finish, { once: true });
          window.setTimeout(finish, 15000);
        });
      })
    );
    window.print();
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/90 flex items-center justify-center p-2 sm:p-4 overflow-y-auto print-modal-overlay">
      <div className="w-full max-w-5xl rounded-xl border border-slate-700 bg-slate-900 text-slate-100 my-4 print-container overflow-hidden shadow-2xl">
        {/* Toolbar */}
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 no-print">
          <div>
            <h3 className="text-sm font-bold text-white">
              Dokumen SPJ Resmi UNS (Legal Portrait · {totalPages} Halaman)
            </h3>
            <p className="text-xs text-slate-400">
              Rekap, Kuitansi, SPBy, dan Lampiran Struk ({invoicesPerPage} struk per lembar)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={spjSortBy}
              onChange={(e) => onChangeSort(e.target.value as SpjSortOption)}
              aria-label="Urutan cetak SPJ"
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-medium text-slate-100"
            >
              <option value="total-desc">Nominal Terbesar</option>
              <option value="total-asc">Nominal Terkecil</option>
              <option value="name-asc">Nama Driver (A-Z)</option>
              <option value="nopol-asc">Nomor Polisi</option>
              <option value="card-asc">Nomor e-Toll</option>
              <option value="master-order">Urutan Master</option>
            </select>

            <div className="inline-flex rounded-lg bg-slate-800 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setInvoicesPerPage(4)}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  invoicesPerPage === 4 ? 'bg-blue-600 text-white' : 'text-slate-300'
                }`}
              >
                4/Hal
              </button>
              <button
                type="button"
                onClick={() => setInvoicesPerPage(6)}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  invoicesPerPage === 6 ? 'bg-blue-600 text-white' : 'text-slate-300'
                }`}
              >
                6/Hal
              </button>
            </div>

            <div className="inline-flex rounded-lg bg-slate-800 p-0.5 text-xs">
              {(
                [
                  ['ALL', 'Semua'],
                  ['REKAP', 'Rekap'],
                  ['KUITANSI', 'Kuitansi'],
                  ['SPBY', 'SPBy'],
                  ['INVOICES', 'Struk'],
                ] as Array<[DocView, string]>
              ).map(([view, label]) => (
                <button
                  key={view}
                  type="button"
                  onClick={() => setSelectedDocView(view)}
                  className={`px-2.5 py-1 rounded-md font-medium ${
                    selectedDocView === view ? 'bg-amber-500 text-slate-950' : 'text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak / PDF</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau SPJ"
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Sheets */}
        <div className="p-4 sm:p-8 bg-slate-200 dark:bg-slate-800 max-h-[82vh] overflow-y-auto custom-scrollbar print-scroll-wrapper">
          {/* Page 1: Rekap */}
          {(selectedDocView === 'ALL' || selectedDocView === 'REKAP') && (
            <div className="legal-sheet official-doc">
              <div className="text-center text-[11pt] mb-5 leading-snug">
                <p className="mb-1">Rincian Kebutuhan isi pulsa Elektronik jalan Tol (E-Toll)</p>
                <p>Kantor Pusat {spjProfile.institutionName} bulan {monthLabel}</p>
              </div>

              <table className="w-full text-[9.5pt] border-collapse border border-black mb-1">
                <thead>
                  <tr className="text-center border-b border-black">
                    <th className="w-9 font-normal">No</th>
                    <th className="text-center font-normal tracking-[0.25em]">N a m a</th>
                    <th className="w-28 text-center font-normal">No. Polisi</th>
                    <th className="w-44 text-center font-normal">Nomor Kartu E-Toll</th>
                    <th className="w-40 text-center font-normal">Jumlah Uang</th>
                  </tr>
                </thead>
                <tbody>
                  {displayList.map((c, idx) => (
                    <tr key={c.cleanDigits}>
                      <td className="text-center">{idx + 1}</td>
                      <td className="text-left px-2">{c.name}</td>
                      <td className="text-center">{c.nopol}</td>
                      <td className="text-center font-mono">{c.number}</td>
                      <td className="text-right px-2">
                        <div className="flex justify-between w-full">
                          <span>Rp</span>
                          <span>{formatNumberOnly(c.total)},00</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={4} className="text-left px-2">
                      Jumlah
                    </td>
                    <td className="text-right px-2 font-bold">
                      <div className="flex justify-between w-full">
                        <span>Rp</span>
                        <span>{formatNumberOnly(totalAmount)},00</span>
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={5} className="px-3 py-1.5">
                      <div className="flex justify-between w-full">
                        <span>Terbilang</span>
                        <span className="font-bold">{terbilangRupiah(totalAmount)}</span>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="flex justify-between mt-9 px-10 text-[9.5pt]">
                <div>
                  <p>{spjProfile.kasubditTitle}</p>
                  <div className="h-[72px]" />
                  <p className="font-bold">{spjProfile.kasubditName}</p>
                  <p className="font-bold">NIP {spjProfile.kasubditNip}</p>
                </div>
                <div>
                  <p>{spjProfile.applicantTitle}</p>
                  <div className="h-[72px]" />
                  <p className="font-bold">{spjProfile.applicantName}</p>
                  <p className="font-bold">NIP {spjProfile.applicantNip}</p>
                </div>
              </div>
            </div>
          )}

          {/* Page 2: Kuitansi */}
          {(selectedDocView === 'ALL' || selectedDocView === 'KUITANSI') && (
            <div className="legal-sheet official-doc">
              <div className="border-[1.5px] border-black p-6 text-[9.5pt] leading-normal">
                <div className="flex justify-end mb-2">
                  <div className="w-56 space-y-0.5 text-[8.5pt]">
                    <div className="flex"><span className="w-24">TA</span><span>: {spjProfile.ta}</span></div>
                    <div className="flex"><span className="w-24">Nomor Bukti</span><span>: {spjProfile.buktiNo}</span></div>
                    <div className="flex"><span className="w-24">Mata Anggaran</span><span>: {spjProfile.mak}</span></div>
                  </div>
                </div>

                <div className="text-center font-bold text-[11.5pt] tracking-wider mb-2">
                  KUITANSI
                </div>
                <div className="border-t-[1.5px] border-black my-1.5" />

                <div className="py-1.5 space-y-2.5">
                  <div className="flex items-start">
                    <span className="w-36 shrink-0">Sudah terima dari</span>
                    <span className="w-4 shrink-0">:</span>
                    <span className="font-bold uppercase">
                      PEJABAT PEMBUAT KOMITMEN {spjProfile.companyName}
                    </span>
                  </div>
                  <div className="flex items-center">
                    <span className="w-36 shrink-0">Jumlah uang</span>
                    <span className="w-4 shrink-0">:</span>
                    <span className="font-bold text-[10.5pt]">
                      Rp{formatNumberOnly(totalAmount)}
                    </span>
                  </div>
                  <div className="flex items-center">
                    <span className="w-36 shrink-0">Terbilang</span>
                    <span className="w-4 shrink-0">:</span>
                    <div className="flex-1 border-[1.5px] border-black py-1 px-3 text-center font-bold italic text-[9pt]">
                      {terbilangRupiah(totalAmount)}
                    </div>
                  </div>
                  <div className="flex items-start">
                    <span className="w-36 shrink-0">Untuk pembayaran</span>
                    <span className="w-4 shrink-0">:</span>
                    <span className="flex-1 leading-relaxed">
                      Biaya pembelian isi pulsa kartu elektronik jalan Toll (E-Toll) di {spjProfile.institutionName} bulan {monthLabel} dengan nota terlampir :
                    </span>
                  </div>
                </div>

                <div className="border-b-[1.5px] border-black mt-2 mb-6" />

                <div className="space-y-8 px-4">
                  <table className="w-full text-left border-none-table">
                    <tbody>
                      <tr style={{ verticalAlign: 'top' }}>
                        <td style={{ width: '54%' }}>
                          <p>&nbsp;</p>
                          <p>Mengetahui,</p>
                          <p>{spjProfile.kasubditTitle}</p>
                        </td>
                        <td style={{ width: '46%', paddingLeft: '36px' }}>
                          <p>{spjProfile.city},</p>
                          <p>Yang membayarkan</p>
                          <p>{spjProfile.applicantTitle}</p>
                        </td>
                      </tr>
                      <tr><td colSpan={2} style={{ height: '62px' }} /></tr>
                      <tr>
                        <td>
                          <p className="font-bold">{spjProfile.kasubditName}</p>
                          <p className="font-bold">NIP {spjProfile.kasubditNip}</p>
                        </td>
                        <td style={{ paddingLeft: '36px' }}>
                          <p className="font-bold">{spjProfile.applicantName}</p>
                          <p className="font-bold">NIP {spjProfile.applicantNip}</p>
                        </td>
                      </tr>
                    </tbody>
                  </table>

                  <table className="w-full text-left border-none-table">
                    <tbody>
                      <tr style={{ verticalAlign: 'top' }}>
                        <td style={{ width: '54%' }}>
                          <p>Setuju dibebankan pada MA berkenaan.</p>
                          <p>An. Kuasa Pengguna Anggaran</p>
                          <p>{spjProfile.ppkTitle}</p>
                          <p>{spjProfile.unitOffice}</p>
                        </td>
                        <td style={{ width: '46%', paddingLeft: '36px' }}>
                          <p>Lunas dibayar Tanggal :</p>
                          <p>&nbsp;</p>
                          <p>{spjProfile.bppTitle}</p>
                          <p>{spjProfile.unitOffice}</p>
                        </td>
                      </tr>
                      <tr><td colSpan={2} style={{ height: '62px' }} /></tr>
                      <tr>
                        <td>
                          <p className="font-bold">{spjProfile.ppkName}</p>
                          <p className="font-bold">NIP {spjProfile.ppkNip}</p>
                        </td>
                        <td style={{ paddingLeft: '36px' }}>
                          <p className="font-bold">{spjProfile.bppName}</p>
                          <p className="font-bold">NIP {spjProfile.bppNip}</p>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Page 3: SPBy */}
          {(selectedDocView === 'ALL' || selectedDocView === 'SPBY') && (
            <div className="legal-sheet official-doc">
              <div className="border-[1.5px] border-black p-6 text-[9pt] leading-normal">
                <div className="text-center font-bold text-[9.5pt] tracking-wide mb-3 uppercase">
                  <p>{spjProfile.ministry}</p>
                  <p>{spjProfile.companyName}</p>
                </div>

                <div className="text-center font-bold mb-3">
                  <span className="text-[10.5pt] uppercase underline underline-offset-4">
                    SURAT PERINTAH BAYAR
                  </span>
                </div>

                <div className="flex justify-center gap-12 text-[9pt] font-bold mb-3">
                  <div>Tanggal : <span className="font-normal">{spjProfile.spbyDate}</span></div>
                  <div>Nomor : <span className="font-normal">{spjProfile.spbyNo}</span></div>
                </div>

                <p className="text-[8.5pt] mb-2 text-justify">
                  Saya yang bertanda tangan di bawah ini selaku {spjProfile.ppkTitle} memerintahkan {spjProfile.bppTitle} agar melakukan pembayaran sejumlah :
                </p>

                <div className="border-t-[1.5px] border-b-[1.5px] border-black py-1.5 my-2 text-center">
                  <p className="font-bold text-[10pt]">Rp{formatNumberOnly(totalAmount)}</p>
                  <p className="font-bold italic text-[9pt]">( {terbilangRupiah(totalAmount)} )</p>
                </div>

                <div className="py-1 space-y-2 text-[8.5pt]">
                  <div className="flex">
                    <span className="w-32 shrink-0">Kepada</span>
                    <span className="w-4 shrink-0">:</span>
                    <span className="font-bold">{spjProfile.applicantName}</span>
                  </div>
                  <div className="flex">
                    <span className="w-32 shrink-0">Untuk Pembayaran</span>
                    <span className="w-4 shrink-0">:</span>
                    <span className="flex-1">
                      Biaya pembelian isi kartu elektronik jalan toll (E-Toll) di {spjProfile.institutionName} Bulan {monthLabel}
                    </span>
                  </div>
                  <div>
                    <p>Atas dasar :</p>
                    <div className="pl-3 space-y-0.5 mt-0.5">
                      <div className="flex"><span className="w-52">1. Kuitansi / bukti pembelian</span><span>: terlampir</span></div>
                      <div className="flex"><span className="w-52">2. Nota / bukti penerimaan</span><span>: ....................</span></div>
                      <div className="flex"><span className="w-52">3. Bukti lainnya</span><span>: ....................</span></div>
                    </div>
                  </div>
                  <div className="pt-1 space-y-0.5">
                    <p>dibebankan pada</p>
                    <div className="flex"><span className="w-40">Kegiatan/ Output/ MAK</span><span className="font-mono">: {spjProfile.mak}</span></div>
                    <div className="flex"><span className="w-40">Kode</span><span>:</span></div>
                  </div>
                </div>

                <div className="border-t-[1.5px] border-black pt-3 mt-6 text-[8.5pt]">
                  <table className="w-full text-left border-none-table">
                    <tbody>
                      <tr style={{ verticalAlign: 'top' }}>
                        <td style={{ width: '33.33%' }}>
                          <p>&nbsp;</p>
                          <p>Setuju/lunas dibayar</p>
                          <p>{spjProfile.bppTitle}</p>
                          <p>{spjProfile.unitOffice}</p>
                        </td>
                        <td style={{ width: '33.33%' }}>
                          <p>&nbsp;</p>
                          <p>Diterima tanggal ..................</p>
                          <p>Penerima Uang/Uang Muka Kerja</p>
                        </td>
                        <td style={{ width: '33.33%' }}>
                          <p>{spjProfile.city},</p>
                          <p>a.n. Kuasa Pengguna Anggaran</p>
                          <p>{spjProfile.ppkTitle}</p>
                          <p>{spjProfile.unitOffice}</p>
                        </td>
                      </tr>
                      <tr><td colSpan={3} style={{ height: '70px' }} /></tr>
                      <tr>
                        <td>
                          <p className="font-bold">{spjProfile.bppName}</p>
                          <p className="font-bold">NIP {spjProfile.bppNip}</p>
                        </td>
                        <td>
                          <p className="font-bold">{spjProfile.applicantName}</p>
                          <p className="font-bold">NIP {spjProfile.applicantNip}</p>
                        </td>
                        <td>
                          <p className="font-bold">{spjProfile.ppkName}</p>
                          <p className="font-bold">NIP {spjProfile.ppkNip}</p>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Page 4+: Lampiran Struk */}
          {(selectedDocView === 'ALL' || selectedDocView === 'INVOICES') &&
            invoicePages.map((group, pageIdx) => {
              const is4 = invoicesPerPage === 4;
              const cardHeight = is4 ? '144mm' : '96mm';
              const imgMaxHeight = is4 ? '130mm' : '80mm';
              return (
                <div key={pageIdx} className="legal-sheet-narrow official-doc">
                  <div className="border-b-[1.5px] border-black pb-1 mb-2 text-center">
                    <p className="font-bold text-[10pt] uppercase">
                      LAMPIRAN BUKTI TRANSAKSI & STRUK TOP-UP E-TOLL
                    </p>
                    <p className="text-[8pt]">
                      {spjProfile.unitOffice} {spjProfile.institutionName} · Periode {monthLabel} (Lembar {pageIdx + 1} dari {invoicePages.length})
                    </p>
                  </div>

                  <div className={`grid grid-cols-2 ${is4 ? 'gap-3.5' : 'gap-2'}`}>
                    {group.map((inv, idx) => {
                      const directUrl = getGoogleDriveDirectImageUrl(inv.gdriveUrl);
                      return (
                        <div
                          key={`${inv.invoiceNumber}_${idx}`}
                          className="flex flex-col items-center justify-between p-1 border border-dashed border-gray-400 rounded bg-white"
                          style={{ height: cardHeight, breakInside: 'avoid' }}
                        >
                          <div className="w-full flex-1 flex items-center justify-center overflow-hidden p-0.5">
                            {directUrl ? (
                              <img
                                src={directUrl}
                                alt={`Struk ${inv.invoiceNumber}`}
                                referrerPolicy="no-referrer"
                                className="w-auto max-w-full object-contain mx-auto receipt-hd-img"
                                style={{ maxHeight: imgMaxHeight }}
                                onError={(e) => {
                                  e.currentTarget.style.display = 'none';
                                  const sibling = e.currentTarget.nextElementSibling as HTMLElement | null;
                                  if (sibling) sibling.style.display = 'flex';
                                }}
                              />
                            ) : null}
                            <div
                              className={`flex-col items-center justify-center text-center p-3 border border-gray-400 rounded w-full ${
                                directUrl ? 'hidden' : 'flex'
                              }`}
                              style={{ height: `calc(${cardHeight} - 16mm)` }}
                            >
                              <Receipt className="w-8 h-8 text-gray-500 mb-1" />
                              <p className="font-bold text-[9pt] text-gray-800 uppercase">
                                BUKTI STRUK PEMBELIAN
                              </p>
                              <p className="text-[8.5pt] font-bold text-gray-700 mt-1">
                                Rp{formatNumberOnly(inv.amount)},00
                              </p>
                              <p className="text-[7.5pt] text-gray-500 mt-0.5">
                                Invoice: {inv.invoiceNumber}
                              </p>
                            </div>
                          </div>

                          <div className="w-full text-center pt-1 font-mono text-[8pt] text-gray-900 border-t border-gray-300 shrink-0">
                            <strong>{inv.rekapNo}.</strong> Kartu: {inv.etollNumber} | Tgl: {formatDateIndo(inv.date)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
        </div>
      </div>
    </div>
  );
}
