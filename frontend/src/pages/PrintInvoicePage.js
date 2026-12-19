import React, { useEffect, useState } from 'react';
import { useParams, useLocation } from 'react-router-dom';
import { t } from '../i18n/i18n';
import { useNavigate } from 'react-router-dom';
import { sharePdfDocument } from '../utils/documentShare';
import { getCurrentLanguage } from '../i18n/i18n';
import { tradingLocal } from '../offline/tradingData';
const API = process.env.REACT_APP_API_BASE_URL;

// A document is printed only when the server really returned one: a successful status and the invoice markup.
// Error text, empty bodies and JSON error replies are never shown or sent to the printer.
const readPrintableHtml = async (response) => {
  if (!response?.ok) throw new Error('Print document could not be loaded');
  const text = await response.text();
  if (!/class="container"/.test(text) || !/<table[\s>]/i.test(text)) throw new Error('Print document is not valid');
  return text;
};

// The document number the server printed (shared by Invoice, Sale Return and Quotation), used to name PDF files.
const readDocumentNumber = (markup) => {
  const match = /data-document-number="([^"]*)"/.exec(markup || '');
  if (!match) return '';
  return match[1]
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '');
};

const PrintInvoicePage = () => {
  const { type, id } = useParams();
  const location = useLocation();
  const queryParams = new URLSearchParams(location.search);
  const autoPrint = queryParams.get('autoprint') === 'true' || location.state?.autoPrint;
  const [html, setHtml] = useState('');
  const [pdfLoading, setPdfLoading] = useState(false);
  const [shareLoading, setShareLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const navigate = useNavigate();
  // An offline document (type "local") is the same page: its markup comes from the protected local store, not the API.
  const isLocal = type === 'local';
  const returnTo =
    location.state?.returnTo ||
    (type === 'quotation' && id ? `/create-sale?quotationId=${id}` : '/create-sale');

  const isPreview = location.state?.isPreview;
  // The language selected for this print: Preview, Print, Download PDF and Share PDF all use the same one.
  const printLang = getCurrentLanguage();
  const langQuery = `?lang=${encodeURIComponent(printLang)}`;
  const documentNumber = readDocumentNumber(html);
  const withLang = (invoiceData) => ({ ...invoiceData, lang: invoiceData?.lang || printLang });

  useEffect(() => {
    const fetchHtml = async () => {
      try {
        if (isLocal) {
          setHtml(await tradingLocal('render', id, getCurrentLanguage(), 'preview'));
          return;
        }

        const token = localStorage.getItem('token');

        /* ================= PREVIEW MODE (Unsaved Invoice) ================= */
        if (isPreview && location.state?.invoiceData) {
          let previewUrl = '';

          if (type === 'sale') {
            previewUrl = `${API}/api/print/sale-preview`;
          }

          if (type === 'refund') {
            previewUrl = `${API}/api/print/sale-return-preview`;
          }

          const res = await fetch(previewUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(withLang(location.state.invoiceData)),
          });

          setHtml(await readPrintableHtml(res));
          setLoading(false);
          return;
        }

        /* ================= SAVED INVOICE ================= */
        if (type === 'sale') {
          const res = await fetch(`${API}/api/print/sale-html/${id}${langQuery}`, {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });

          setHtml(await readPrintableHtml(res));
        }

        if (type === 'refund') {
          const res = await fetch(`${API}/api/print/sale-return-html/${id}${langQuery}`, {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });

          setHtml(await readPrintableHtml(res));
        }

        if (type === 'quotation') {
          const res = await fetch(`${API}/api/print/quotation-html/${id}${langQuery}`, {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });

          setHtml(await readPrintableHtml(res));
        }
      } catch (err) {
        console.error('Print HTML load error:', err);
        setLoadError(isLocal ? err.message || t('alerts.pdfFailed') : t('alerts.loadInvoiceFailed'));
      } finally {
        setLoading(false);
      }
    };

    fetchHtml();
  }, [id, type, isPreview, isLocal, location.state, langQuery]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!html || !autoPrint) return;

    const timer = setTimeout(() => {
      const handleAfterPrint = () => {
        window.removeEventListener('afterprint', handleAfterPrint);

        navigate(type === 'quotation' || isLocal ? returnTo : '/create-sale', {
          replace: true,
        });

        if (type !== 'quotation' && !isLocal) window.location.reload();
      };

      window.addEventListener('afterprint', handleAfterPrint);

      window.print();
    }, 700);

    return () => clearTimeout(timer);
  }, [html, autoPrint, navigate, returnTo, type, isLocal]);

  if (loading) {
    return <div className="p-6 text-center text-gray-600">{t('print.preparingPreview')}</div>;
  }

  if (loadError || !html) {
    return (
      <div className="p-6 text-center text-red-700" role="alert">
        {loadError}
        <div className="mt-4">
          <button type="button" onClick={() => navigate(returnTo, { replace: true })} className="rounded border border-gray-300 px-5 py-2 text-gray-700">
            {t('common.back')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white p-6" style={{ height: '100vh', overflowY: 'auto' }}>
      {/* Top Bar (Not Printed) */}
      <div className="flex justify-end gap-2 mb-4 no-print">
        {type === 'quotation' && (
          <button
            type="button"
            onClick={() => navigate(returnTo)}
            className="rounded border border-gray-300 px-5 py-2 text-gray-700 hover:bg-gray-100"
          >
            {t('common.back')}
          </button>
        )}
        <button
          onClick={() => {
            if (type === 'quotation') {
              window.addEventListener('afterprint', () => navigate(returnTo), { once: true });
            }
            window.print();

            if (isPreview) {
              setTimeout(() => {
                navigate('/create-sale');
              }, 500);
            }
          }}
          className="px-5 py-2 bg-gray-700 text-white rounded shadow"
        >
          {t('print')}
        </button>

        <button
          disabled={pdfLoading}
          onClick={async () => {
            try {
              setPdfLoading(true);

              if (isLocal) {
                const bytes = await tradingLocal('render', id, getCurrentLanguage(), 'pdf');
                const number = (await tradingLocal('open', id))?.source?.number || id;
                const localUrl = window.URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
                const localLink = document.createElement('a');
                localLink.href = localUrl;
                localLink.download = `Invoice-${number}.pdf`;
                document.body.appendChild(localLink);
                localLink.click();
                localLink.remove();
                window.URL.revokeObjectURL(localUrl);
                return;
              }

              const token = localStorage.getItem('token');
              let res;

              /* ================= PREVIEW MODE PDF ================= */
              if (isPreview && location.state?.invoiceData) {
                if (type === 'sale') {
                  res = await fetch(`${API}/api/print/sale-pdf`, {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${token}`,
                    },
                    body: JSON.stringify(withLang(location.state.invoiceData)),
                  });
                }

                if (type === 'refund') {
                  res = await fetch(`${API}/api/print/sale-return-pdf`, {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${token}`,
                    },
                    body: JSON.stringify(withLang(location.state.invoiceData)),
                  });
                }
              } else {
                /* ================= SAVED PDF ================= */
                if (type === 'sale') {
                  res = await fetch(`${API}/api/print/sale-pdf/${id}${langQuery}`, {
                    headers: {
                      Authorization: `Bearer ${token}`,
                    },
                  });
                }

                if (type === 'refund') {
                  res = await fetch(`${API}/api/print/sale-return-pdf/${id}${langQuery}`, {
                    headers: {
                      Authorization: `Bearer ${token}`,
                    },
                  });
                }

                if (type === 'quotation') {
                  res = await fetch(`${API}/api/print/quotation-pdf/${id}${langQuery}`, {
                    headers: {
                      Authorization: `Bearer ${token}`,
                    },
                  });
                }
              }

              if (!res?.ok) throw new Error('PDF could not be generated');
              const blob = await res.blob();
              if (!blob.size || (blob.type && blob.type !== 'application/pdf')) throw new Error('Invalid PDF');
              const url = window.URL.createObjectURL(blob);

              const billNo =
                location.state?.quotationNo ||
                documentNumber ||
                location.state?.invoiceData?.billNo ||
                id ||
                'Preview';
              const filePrefix = type === 'quotation' ? 'Quotation' : type === 'refund' ? 'SaleReturn' : 'Invoice';

              const a = document.createElement('a');
              a.href = url;
              a.download = `${filePrefix}-${billNo}.pdf`;

              document.body.appendChild(a);
              a.click();
              a.remove();
              window.URL.revokeObjectURL(url);
            } catch (err) {
              alert(t('alerts.pdfFailed'));
            } finally {
              setPdfLoading(false);
            }
          }}
          className={`px-5 py-2 text-white rounded shadow ${
            pdfLoading ? 'bg-gray-400 cursor-not-allowed' : 'bg-blue-600 hover:bg-blue-700'
          }`}
        >
          {pdfLoading ? `⏳ ${t('pdf.preparing')}` : `📄 ${t('pdf.download')}`}
        </button>

        {!isLocal && (
        <button
          disabled={shareLoading}
          onClick={async () => {
            try {
              setShareLoading(true);

              const token = localStorage.getItem('token');
              let pdfUrl = '';
              let fetchOptions = {};

              if (isPreview && location.state?.invoiceData) {
                if (type === 'sale') {
                  pdfUrl = `${API}/api/print/sale-pdf`;
                }

                if (type === 'refund') {
                  pdfUrl = `${API}/api/print/sale-return-pdf`;
                }

                fetchOptions = {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify(withLang(location.state.invoiceData)),
                };
              } else if (type === 'sale') {
                pdfUrl = `${API}/api/print/sale-pdf/${id}${langQuery}`;
              } else if (type === 'refund') {
                pdfUrl = `${API}/api/print/sale-return-pdf/${id}${langQuery}`;
              } else if (type === 'quotation') {
                pdfUrl = `${API}/api/print/quotation-pdf/${id}${langQuery}`;
              }

              if (!pdfUrl) {
                throw new Error('PDF endpoint not found');
              }

              const billNo =
                location.state?.quotationNo ||
                documentNumber ||
                location.state?.invoiceData?.billNo ||
                id ||
                'Preview';
              const filePrefix =
                type === 'quotation' ? 'Quotation' : type === 'refund' ? 'SaleReturn' : 'Invoice';
              const fileName = `${filePrefix}-${billNo}.pdf`;

              await sharePdfDocument({
                pdfUrl,
                token,
                fetchOptions,
                fileName,
                title: fileName,
                text: fileName,
              });
            } catch (err) {
              alert(t('pdf.shareFailed'));
            } finally {
              setShareLoading(false);
            }
          }}
          className={`px-5 py-2 text-white rounded shadow ${
            shareLoading ? 'bg-gray-400 cursor-not-allowed' : 'bg-cyan-600 hover:bg-cyan-700'
          }`}
        >
          {shareLoading ? `Preparing ${t('pdf.download')}` : t('pdf.share')}
        </button>
        )}
      </div>

      {/* HTML Render */}
      <div style={{ minHeight: '100%', paddingBottom: '50px' }}>
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>
  );
};

export default PrintInvoicePage;
