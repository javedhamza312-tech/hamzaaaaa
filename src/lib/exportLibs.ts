/**
 * The PDF and Excel libraries are large, so they are fetched when first needed (and quietly after
 * the app has opened) instead of holding up every screen.
 */
function explain(error: unknown): never {
  window.alert('Could not prepare the file. Check your internet connection and try again.');
  throw error;
}

export const loadPdfLibs = () =>
  Promise.all([import('jspdf'), import('jspdf-autotable')]).then(
    ([pdf, table]) => ({ jsPDF: pdf.default, autoTable: table.default }),
    explain
  );

export const loadExcel = () => import('xlsx').catch(explain);

/** Fetched in the background so exports are instant and also work offline. */
export const preloadExportLibs = () => {
  void Promise.all([import('jspdf'), import('jspdf-autotable'), import('xlsx')]).catch(() => undefined);
};
