import { getFriendlyErrorMessage } from './errorUtils';
import { openBackScreen } from './useBackToClose';

/** "Are you sure?" with Yes / No buttons (the browser's own box only offers OK / Cancel). */
export function confirmDelete(question = 'Are you sure you want to delete this?'): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'm-auto w-[90vw] max-w-xs rounded-xl p-5 shadow-xl backdrop:bg-black/40';
    const text = document.createElement('p');
    text.className = 'text-sm font-semibold text-slate-900 break-words';
    text.textContent = question;
    const row = document.createElement('div');
    row.className = 'mt-4 flex justify-end gap-2';
    const button = (label: string, value: string, style: string) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = label;
      el.className = `min-h-[44px] min-w-[88px] rounded-lg text-sm font-bold cursor-pointer ${style}`;
      el.onclick = () => dialog.close(value);
      return el;
    };
    // "No" comes first so that it is the focused button.
    row.append(
      button('No', 'no', 'border border-slate-300 text-slate-700'),
      button('Yes', 'yes', 'bg-red-600 text-white')
    );
    dialog.append(text, row);
    // The phone's back button answers "No" (some browsers close the box themselves, which does the same).
    const done = openBackScreen(() => dialog.close('no'));
    dialog.addEventListener('close', () => {
      done();
      dialog.remove();
      resolve(dialog.returnValue === 'yes');
    });
    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

/** Ask first, and show why when something cannot be deleted. */
export async function confirmAndDelete(remove: () => Promise<unknown>, question?: string): Promise<void> {
  if (!(await confirmDelete(question))) return;
  try {
    await remove();
  } catch (err) {
    window.alert(getFriendlyErrorMessage(err, 'Could not delete. Please try again.'));
  }
}
