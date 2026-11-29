// The roster export as an Excel file. exceljs is loaded only when someone asks for one.
import { EXPORT_HEAD, exportCells, type ExportRow } from '@/lib/rosterActivity';

export async function rosterXlsx(rows: ExportRow[], now: number): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Roster');
  ws.addRow(EXPORT_HEAD);
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  // A name can't become a formula in Excel: cells are written as values, never parsed.
  for (const r of exportCells(rows, now)) ws.addRow(r);
  for (const c of [4, 8, 11]) ws.getColumn(c).numFmt = 'yyyy-mm-dd';
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: EXPORT_HEAD.length } };
  ws.columns.forEach((col) => (col.width = 16));
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
