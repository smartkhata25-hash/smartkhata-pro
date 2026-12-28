import { getCurrentLanguage } from '../i18n/i18n';

const getToken = () => localStorage.getItem('token');

const buildHeaders = (hasBody = false) => {
  const token = getToken();
  const headers = {};

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (hasBody) {
    headers['Content-Type'] = 'application/json';
  }

  return headers;
};

const readErrorMessage = async (response, fallback) => {
  try {
    const data = await response.clone().json();
    const message = data?.message || data?.error;
    return typeof message === 'string' && message.length <= 240 &&
      !/[<>\r\n]|\b[A-Z]:[\\/]|(?:^|\s)\/(?:app|home|opt|srv|tmp|usr|var)\//i.test(message)
      ? message : fallback;
  } catch {
    return fallback;
  }
};

export const buildPrintQuery = (params = {}) => {
  const query = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, value);
    }
  });

  if (!query.has('lang')) {
    query.set('lang', getCurrentLanguage());
  }

  return query.toString();
};

export const fetchBackendPrintHtml = async (url, options = {}) => {
  const { method = 'GET', body } = options;
  const hasBody = body !== undefined;

  const response = await fetch(url, {
    method,
    headers: buildHeaders(hasBody),
    body: hasBody ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Print failed'));
  }

  return response.text();
};

export const reserveBackendPrintWindow = (documentLabel = 'invoice') => {
  const printWindow = window.open('', '_blank');

  if (!printWindow) {
    throw new Error('Print window blocked');
  }

  printWindow.document.open();
  const label = documentLabel === 'voucher' ? 'voucher' : 'invoice';
  printWindow.document.write(
    `<!doctype html><html><head><title>Preparing ${label}...</title></head><body style="font-family:sans-serif;padding:24px">Preparing ${label}...</body></html>`
  );
  printWindow.document.close();

  return printWindow;
};

export const openBackendPrintWindow = async ({
  url,
  method = 'GET',
  body,
  targetWindow = null,
  documentLabel = 'invoice',
}) => {
  const printWindow = targetWindow || reserveBackendPrintWindow(documentLabel);

  if (printWindow.closed) {
    throw new Error('Print window blocked');
  }

  try {
    const html = await fetchBackendPrintHtml(url, { method, body });
    let printed = false;

    const printOnce = () => {
      if (printed || printWindow.closed) return;
      printed = true;
      printWindow.focus();
      printWindow.print();
    };

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.onload = printOnce;

    setTimeout(printOnce, 500);
  } catch (error) {
    printWindow.close();
    throw error;
  }
};

export const openBackendPreviewWindow = async ({ url, method = 'GET', body }) => {
  const previewWindow = window.open('', '_blank');

  if (!previewWindow) {
    throw new Error('Print window blocked');
  }

  try {
    const html = await fetchBackendPrintHtml(url, { method, body });

    previewWindow.document.open();
    previewWindow.document.write(html);
    previewWindow.document.close();
  } catch (error) {
    previewWindow.close();
    throw error;
  }
};

export const downloadBackendPdf = async ({ url, method = 'GET', body, fileName, validatePdf = false }) => {
  const hasBody = body !== undefined;

  const response = await fetch(url, {
    method,
    headers: buildHeaders(hasBody),
    body: hasBody ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'PDF generation failed'));
  }

  const blob = await response.blob();
  if (validatePdf && (!/^application\/pdf(?:;|$)/i.test(blob.type) || await blob.slice(0, 5).text() !== '%PDF-')) {
    throw new Error('The server did not return a readable PDF.');
  }
  const responseFilename = validatePdf
    ? response.headers.get('Content-Disposition')?.match(/filename="?([a-z0-9._-]+\.pdf)"?/i)?.[1]
    : undefined;
  const objectUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = objectUrl;
  link.download = responseFilename || fileName || 'document.pdf';

  document.body.appendChild(link);
  link.click();
  link.remove();

  window.URL.revokeObjectURL(objectUrl);
};
