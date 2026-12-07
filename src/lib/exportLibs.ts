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
  // One after the other (not together), so no single stretch of work is long enough to be felt.
  void (async () => {
    for (const load of [() => import('jspdf'), () => import('jspdf-autotable'), () => import('xlsx')]) {
      await load().catch(() => undefined);
      await new Promise((resolve) => window.setTimeout(resolve, 400));
    }
  })();
};
