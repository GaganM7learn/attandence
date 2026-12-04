import type { VercelRequest, VercelResponse } from '@vercel/node';
import ExcelJS from 'exceljs';
import { requireAuthenticatedHost } from '../_lib/auth.js';
import { requireMethod, sendError } from '../_lib/http.js';

interface RegistrationDbRow {
  id: string;
  name: string;
  roll_number: string;
  email: string;
  section: string;
  branch: string;
  status: 'PENDING' | 'ACCEPTED';
  created_at: string;
  accepted_at: string | null;
  accepted_by: string | null;
}

function formatReadableDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(date) + ' IST';
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, ['GET'])) return;

  const auth = await requireAuthenticatedHost(req, res, { requiredRole: 'admin' });
  if (!auth) return;

  const { supabase } = auth;

  try {
    // Load host email dictionary for Accepted By column
    const { data: hostRows, error: hostError } = await supabase
      .from('host_profiles')
      .select('id, email');

    if (hostError) {
      sendError(res, 500, 'Failed to read host metadata for export.', 'EXPORT_HOST_QUERY_FAILED');
      return;
    }

    const hostEmailMap = new Map<string, string>();
    for (const hp of hostRows ?? []) {
      hostEmailMap.set(hp.id, hp.email);
    }

    // Batch-fetch all registrations in chunks of 1,000 so exports scale past default query caps
    const allRows: RegistrationDbRow[] = [];
    const batchSize = 1000;
    let offset = 0;

    while (true) {
      const { data: batch, error: batchError } = await supabase
        .from('registrations')
        .select('id, name, roll_number, email, section, branch, status, created_at, accepted_at, accepted_by')
        .order('created_at', { ascending: true })
        .range(offset, offset + batchSize - 1);

      if (batchError) {
        sendError(res, 500, 'Failed to export student registrations.', 'EXPORT_QUERY_FAILED');
        return;
      }

      const rows = (batch ?? []) as RegistrationDbRow[];
      allRows.push(...rows);
      if (rows.length < batchSize) break;
      offset += batchSize;
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'NxGen Administration';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Student Registrations', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    sheet.columns = [
      { header: 'S.No', key: 'sno', width: 8 },
      { header: 'Name', key: 'name', width: 28 },
      { header: 'Roll Number', key: 'rollNumber', width: 18 },
      { header: 'Email', key: 'email', width: 32 },
      { header: 'Section', key: 'section', width: 11 },
      { header: 'Branch', key: 'branch', width: 14 },
      { header: 'Registration Date', key: 'registrationDate', width: 26 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Accepted By', key: 'acceptedBy', width: 26 },
      { header: 'Acceptance Date', key: 'acceptanceDate', width: 26 },
    ];

    const headerRow = sheet.getRow(1);
    headerRow.height = 26;
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFF0FDF4' }, size: 11 };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF0F2E24' },
      };
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF10B981' } },
        bottom: { style: 'medium', color: { argb: 'FF10B981' } },
        left: { style: 'thin', color: { argb: 'FF1F3A32' } },
        right: { style: 'thin', color: { argb: 'FF1F3A32' } },
      };
    });

    allRows.forEach((row, index) => {
      const added = sheet.addRow({
        sno: index + 1,
        name: row.name,
        rollNumber: row.roll_number,
        email: row.email,
        section: row.section,
        branch: row.branch,
        registrationDate: formatReadableDate(row.created_at),
        status: row.status,
        acceptedBy: row.accepted_by ? (hostEmailMap.get(row.accepted_by) ?? 'Unknown Host') : '—',
        acceptanceDate: formatReadableDate(row.accepted_at),
      });

      added.height = 20;
      const isEven = index % 2 === 1;

      added.eachCell((cell, colNumber) => {
        cell.alignment = {
          vertical: 'middle',
          horizontal: colNumber === 1 || colNumber === 5 || colNumber === 8 ? 'center' : 'left',
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };

        if (isEven) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF8FAFC' },
          };
        }

        if (colNumber === 8) {
          cell.font = {
            bold: true,
            color: { argb: row.status === 'ACCEPTED' ? 'FF047857' : 'FFB45309' },
          };
        }
      });
    });

    sheet.autoFilter = {
      from: 'A1',
      to: 'J1',
    };

    const buffer = await workbook.xlsx.writeBuffer();

    res.status(200);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="1.xlsx"');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send(Buffer.from(buffer));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to generate Excel workbook.';
    sendError(res, 500, message, 'EXCEL_EXPORT_FAILED');
  }
}
