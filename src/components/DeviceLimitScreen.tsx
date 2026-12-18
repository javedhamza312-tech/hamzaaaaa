import React from 'react';
import { Smartphone } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { AccountIdBox } from './AccountIdBox';
import { isPlayApp } from '../lib/appMode';

interface Props {
  uid: string;
  devices: number;
}

/** Shown on a paid account when every device it paid for is already in use on other devices. */
const DeviceLimitScreen: React.FC<Props> = ({ uid, devices }) => {
  const { logout } = useBook();
  return (
    <div className="min-h-screen bg-white text-[#17251D] flex flex-col items-center justify-center px-6 py-10">
      <div className="max-w-md w-full text-center space-y-4">
        <div className="mx-auto w-16 h-16 rounded-full bg-[#E8F3EC] flex items-center justify-center">
          <Smartphone className="w-8 h-8 text-[#087C46]" />
        </div>
        <h1 className="text-xl font-bold">Device limit reached</h1>
        <p className="text-sm text-[#5C6B62]">
          {`This subscription is for ${devices} device${devices > 1 ? 's' : ''}, and ${devices > 1 ? 'all of them are' : 'it is'} already in use on other devices. To use this device too, ${isPlayApp() ? 'ask us to free one' : 'buy more devices or ask us to free one'}.`}
        </p>
        <AccountIdBox uid={uid} />
        <button type="button" onClick={() => void logout()} className="w-full h-11 rounded-xl border border-[#D3DDD7] font-semibold">
          Sign out
        </button>
      </div>
    </div>
  );
};

export default DeviceLimitScreen;
