import React from 'react';
import { BackCloses } from '../lib/useBackToClose';

export type MenuItem = { label: string; danger?: boolean; run: () => void };

/** Drop-down menu of the full screens (account, item). */
export const ScreenMenu: React.FC<{ items: MenuItem[]; onClose: () => void; className: string }> = ({
  items,
  onClose,
  className,
}) => (
  <>
    <BackCloses close={onClose} />
    <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={onClose} />
    <div role="menu" className={`absolute z-20 w-52 bg-white border border-slate-200 rounded-md shadow-xl py-1 ${className}`}>
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            item.run();
          }}
          className={`w-full min-h-[40px] px-3 text-left text-sm cursor-pointer hover:bg-slate-50 ${
            item.danger ? 'text-red-600' : 'text-slate-800'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  </>
);
