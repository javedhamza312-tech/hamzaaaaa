import { computeAccess, isUnlockedOnThisDevice, type AccessStatus } from './subscription';
import { useSubscriptionRecord } from './subscriptionRecord';

/** Everything that decides whether this account may work: its trial, what it has paid, and a PIN unlock. */
export function useAccess(user: { uid: string; metadata?: { creationTime?: string } } | null | undefined, pinUnlocked = false): AccessStatus & { loaded: boolean; devices: number } {
  const record = useSubscriptionRecord(user?.uid || '');
  const access = computeAccess({
    accountCreatedAt: user?.metadata?.creationTime,
    unlocked: pinUnlocked || (user ? isUnlockedOnThisDevice(user.uid) : false),
    paidUntil: record.paidUntil,
  });
  return { ...access, loaded: record.loaded, devices: record.devices };
}
