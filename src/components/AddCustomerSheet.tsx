import React, { useMemo, useRef, useState } from 'react';
import { useBackToClose } from '../lib/useBackToClose';
import {
  AlertTriangle,
  BookUser,
  Check,
  CheckSquare,
  ChevronLeft,
  ClipboardPaste,
  FileUp,
  Search,
  ShieldCheck,
  Square,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { formatNumber } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import {
  PickedPhoneContact,
  detectContactPickerCapability,
  findDuplicateCustomers,
  parsePastedContactText,
  parseVCardText,
  requestAndPickContacts,
  validatePhoneNumber,
} from '../lib/phoneContacts';
import {
  CreateCustomerInput,
  createCustomerWithAccount,
  createMultipleCustomersWithAccounts,
} from '../services/firestoreService';
import { Account, AccountWithBalance, CustomerRecord, round2 } from '../types/accounting';
import { NumericInput } from './NumericInput';

interface AddCustomerSheetProps {
  uid: string;
  currency: string;
  defaultCountry?: string;
  existingCustomers: AccountWithBalance[];
  initialMode?: 'choose' | 'manual' | 'contacts';
  onClose: () => void;
  onCustomerCreated: (createdAccount: Account, customer?: CustomerRecord) => void;
  onSelectExistingCustomer: (existingAccount: AccountWithBalance) => void;
}

const PAYMENT_TERMS_OPTIONS = [
  'Cash on Delivery',
  'Due on Receipt',
  'Net 7',
  'Net 15',
  'Net 30',
  'Net 45',
  'Net 60',
];

export const AddCustomerSheet: React.FC<AddCustomerSheetProps> = ({
  uid,
  currency,
  defaultCountry = 'Pakistan',
  existingCustomers,
  initialMode = 'choose',
  onClose,
  onCustomerCreated,
  onSelectExistingCustomer,
}) => {
  useBackToClose(onClose);
  const capability = useMemo(() => detectContactPickerCapability(), []);

  const [step, setStep] = useState<'choose' | 'manual' | 'contacts' | 'review_contact'>(
    initialMode
  );
  const [source, setSource] = useState<'manual' | 'phone_contact'>(
    initialMode === 'contacts' ? 'phone_contact' : 'manual'
  );

  // Editable Customer Form Fields
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsappSameAsMobile, setWhatsappSameAsMobile] = useState(true);
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [email, setEmail] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState(defaultCountry);
  const [taxNumber, setTaxNumber] = useState('');
  const [openingBalance, setOpeningBalance] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('Due on Receipt');
  const [groupName, setGroupName] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmDuplicateOverride, setConfirmDuplicateOverride] = useState(false);

  // Phone Contacts Picker State
  const [pickedContacts, setPickedContacts] = useState<PickedPhoneContact[]>([]);
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  const [contactSearch, setContactSearch] = useState('');
  const [pickingLoading, setPickingLoading] = useState(false);
  const [pickerNotice, setPickerNotice] = useState<{
    type: 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Paste / vCard Fallback State
  const [pasteBoxOpen, setPasteBoxOpen] = useState(capability.mode === 'unsupported');
  const [pastedText, setPastedText] = useState('');
  const vcfInputRef = useRef<HTMLInputElement | null>(null);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const effectiveWhatsapp = whatsappSameAsMobile ? phone : whatsappNumber;

  const duplicateMatches = useMemo(() => {
    if (step !== 'manual' && step !== 'review_contact') return [];
    return findDuplicateCustomers(
      { phone, whatsappNumber: effectiveWhatsapp, email },
      existingCustomers
    );
  }, [step, phone, effectiveWhatsapp, email, existingCustomers]);

  const filteredPickedContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return pickedContacts;
    return pickedContacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phones.some((p) => p.toLowerCase().includes(q)) ||
        c.email.toLowerCase().includes(q) ||
        c.businessName.toLowerCase().includes(q)
    );
  }, [pickedContacts, contactSearch]);

  const populateFormFromContact = (contact: PickedPhoneContact) => {
    setSource('phone_contact');
    setCustomerName(contact.name || '');
    setPhone(contact.selectedPhone || contact.phones[0] || '');
    setWhatsappSameAsMobile(true);
    setWhatsappNumber(contact.selectedPhone || contact.phones[0] || '');
    setEmail(contact.email || '');
    setBusinessName(contact.businessName || '');
    setAddress(contact.address || '');
    setCity(contact.city || '');
    setCountry(contact.country || defaultCountry);
    setTaxNumber('');
    setOpeningBalance('');
    setCreditLimit('');
    setPaymentTerms('Due on Receipt');
    setGroupName('');
    setNotes('');
    setConfirmDuplicateOverride(false);
    setFormError(null);
    setStep('review_contact');
  };

  const resetManualForm = () => {
    setSource('manual');
    setCustomerName('');
    setPhone('');
    setWhatsappSameAsMobile(true);
    setWhatsappNumber('');
    setEmail('');
    setBusinessName('');
    setAddress('');
    setCity('');
    setCountry(defaultCountry);
    setTaxNumber('');
    setOpeningBalance('');
    setCreditLimit('');
    setPaymentTerms('Due on Receipt');
    setGroupName('');
    setNotes('');
    setConfirmDuplicateOverride(false);
    setFormError(null);
    setStep('manual');
  };

  const handleImportFromPhoneContacts = async () => {
    setPickerNotice(null);
    setFormError(null);
    setPickingLoading(true);
    try {
      const result = await requestAndPickContacts({ allowMultiple: true });
      if (result.status === 'picked') {
        setPickedContacts(result.contacts);
        setSelectedContactIds(result.contacts.map((c) => c.tempId));
        if (result.contacts.length === 1) {
          // Single contact selected -> show editable preview directly while keeping list accessible via Back
          populateFormFromContact(result.contacts[0]);
        } else {
          setPickerNotice({
            type: 'info',
            text: `${result.contacts.length} contacts selected. Search, review, edit one, or import multiple at once.`,
          });
        }
      } else if (result.status === 'cancelled') {
        setPickerNotice({
          type: 'info',
          text: 'Contact selection was cancelled. You can try again or add the customer manually.',
        });
      } else if (result.status === 'empty') {
        setPickerNotice({
          type: 'warning',
          text: 'No contacts were returned or selected. Please select a contact or add manually.',
        });
      } else if (result.status === 'permission_denied') {
        setPickerNotice({
          type: 'error',
          text: result.message,
        });
        setPasteBoxOpen(true);
      } else if (result.status === 'unsupported') {
        setPickerNotice({
          type: 'warning',
          text: result.message,
        });
        setPasteBoxOpen(true);
      } else {
        setPickerNotice({
          type: 'error',
          text: result.message,
        });
      }
    } finally {
      setPickingLoading(false);
    }
  };

  const handleParsePastedContacts = () => {
    setPickerNotice(null);
    const parsed = parsePastedContactText(pastedText);
    if (parsed.length === 0) {
      setPickerNotice({
        type: 'warning',
        text: 'Could not detect a contact name, phone number, or email in the pasted text.',
      });
      return;
    }
    setPickedContacts(parsed);
    setSelectedContactIds(parsed.map((c) => c.tempId));
    if (parsed.length === 1) {
      populateFormFromContact(parsed[0]);
    } else {
      setPickerNotice({
        type: 'info',
        text: `Parsed ${parsed.length} contacts from text. Review or select contacts to import.`,
      });
    }
  };

  const handleVCardFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseVCardText(text);
      if (parsed.length === 0) {
        setPickerNotice({
          type: 'warning',
          text: 'No valid contact cards were found in that .vcf file.',
        });
        return;
      }
      setPickedContacts(parsed);
      setSelectedContactIds(parsed.map((c) => c.tempId));
      if (parsed.length === 1) {
        populateFormFromContact(parsed[0]);
      } else {
        setPickerNotice({
          type: 'info',
          text: `Loaded ${parsed.length} contacts from ${file.name}. Select contacts to confirm import.`,
        });
      }
    } catch {
      setPickerNotice({
        type: 'error',
        text: 'Could not read the selected .vcf file.',
      });
    }
  };

  const toggleContactSelection = (tempId: string) => {
    setSelectedContactIds((prev) =>
      prev.includes(tempId) ? prev.filter((id) => id !== tempId) : [...prev, tempId]
    );
  };

  const updatePickedContactPhone = (tempId: string, selectedPhone: string) => {
    setPickedContacts((prev) =>
      prev.map((c) => (c.tempId === tempId ? { ...c, selectedPhone } : c))
    );
  };

  const handleSaveSingleCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || saving) return;
    setFormError(null);

    if (!customerName.trim()) {
      setFormError('Customer Name is required.');
      return;
    }

    const phoneCheck = validatePhoneNumber(phone, { required: true });
    if (!phoneCheck.valid) {
      setFormError(phoneCheck.reason || 'Please enter a valid mobile number.');
      return;
    }

    if (!whatsappSameAsMobile && whatsappNumber.trim()) {
      const waCheck = validatePhoneNumber(whatsappNumber, { required: false });
      if (!waCheck.valid) {
        setFormError(`WhatsApp number: ${waCheck.reason}`);
        return;
      }
    }

    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFormError('Please enter a valid email address.');
      return;
    }

    if (duplicateMatches.length > 0 && !confirmDuplicateOverride) {
      setFormError(
        'A customer with this phone or email already exists. Tap "Open Existing Customer" above or confirm creating a separate record.'
      );
      return;
    }

    const openBal = round2(Math.max(0, Number(openingBalance) || 0));
    const credLim = round2(Math.max(0, Number(creditLimit) || 0));

    setSaving(true);
    try {
      const { account, customer } = await createCustomerWithAccount(uid, {
        customerName: customerName.trim(),
        businessName: businessName.trim(),
        phone: phoneCheck.normalized || phone.trim(),
        whatsappNumber: whatsappSameAsMobile
          ? phoneCheck.normalized || phone.trim()
          : validatePhoneNumber(whatsappNumber).normalized || whatsappNumber.trim(),
        email: email.trim(),
        address: address.trim(),
        city: city.trim(),
        country: country.trim(),
        taxNumber: taxNumber.trim(),
        openingBalance: openBal,
        creditLimit: credLim,
        paymentTerms: paymentTerms.trim(),
        groupName: groupName.trim(),
        notes: notes.trim(),
        source,
      });
      onCustomerCreated(account, customer);
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err, 'Failed to save customer.'));
    } finally {
      setSaving(false);
    }
  };

  const handleBatchImportSelected = async () => {
    if (!uid || saving) return;
    setPickerNotice(null);
    const chosen = pickedContacts.filter((c) => selectedContactIds.includes(c.tempId));
    if (chosen.length === 0) {
      setPickerNotice({ type: 'warning', text: 'Select at least one contact to import.' });
      return;
    }

    const nonDuplicateInputs: CreateCustomerInput[] = [];
    const skippedDuplicates: string[] = [];
    const invalidPhones: string[] = [];

    for (const c of chosen) {
      const chosenPhone = c.selectedPhone || c.phones[0] || '';
      const phoneCheck = validatePhoneNumber(chosenPhone, { required: true });
      if (!phoneCheck.valid) {
        invalidPhones.push(c.name);
        continue;
      }
      const dups = findDuplicateCustomers(
        { phone: phoneCheck.normalized, email: c.email },
        existingCustomers
      );
      if (dups.length > 0) {
        skippedDuplicates.push(`${c.name} (${dups[0].customer.name})`);
        continue;
      }
      nonDuplicateInputs.push({
        customerName: c.name,
        businessName: c.businessName,
        phone: phoneCheck.normalized,
        whatsappNumber: phoneCheck.normalized,
        email: c.email,
        address: c.address,
        city: c.city,
        country: c.country || defaultCountry,
        taxNumber: '',
        openingBalance: 0,
        creditLimit: 0,
        paymentTerms: 'Due on Receipt',
        notes: '',
        source: 'phone_contact',
      });
    }

    if (nonDuplicateInputs.length === 0) {
      const parts: string[] = [];
      if (skippedDuplicates.length > 0) {
        parts.push(`Skipped existing duplicates: ${skippedDuplicates.join(', ')}`);
      }
      if (invalidPhones.length > 0) {
        parts.push(`Invalid/missing phone numbers: ${invalidPhones.join(', ')}`);
      }
      setPickerNotice({
        type: 'warning',
        text: parts.join('. ') || 'No valid new contacts to import. Tap a contact to edit details.',
      });
      return;
    }

    setSaving(true);
    try {
      const createdList = await createMultipleCustomersWithAccounts(uid, nonDuplicateInputs);
      const first = createdList[0];
      if (first) {
        onCustomerCreated(first.account, first.customer);
      } else {
        onClose();
      }
    } catch (err) {
      setPickerNotice({
        type: 'error',
        text: getFriendlyErrorMessage(err, 'Failed to import selected contacts.'),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/55 flex items-end sm:items-center justify-center sm:p-4 overflow-hidden">
      <div className="bg-white w-full sm:max-w-lg max-h-[92dvh] rounded-t-2xl sm:rounded-xl flex flex-col overflow-hidden shadow-2xl">
        {/* Grab handle on mobile */}
        <div className="sm:hidden pt-2 pb-1 bg-[#087C46] flex justify-center">
          <div className="w-10 h-1 rounded-full bg-white/40" />
        </div>

        {/* Green Book Keeper Header */}
        <header className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {step !== 'choose' && (
              <button
                type="button"
                onClick={() => {
                  if (step === 'review_contact' && pickedContacts.length > 1) {
                    setStep('contacts');
                  } else {
                    setStep('choose');
                  }
                }}
                aria-label="Back"
                className="min-h-[36px] min-w-[36px] rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            <div className="min-w-0">
              <h3 className="font-bold text-base truncate">
                {step === 'choose'
                  ? 'Add Customer'
                  : step === 'contacts'
                    ? 'Import from Phone Contacts'
                    : step === 'review_contact'
                      ? 'Confirm Contact Details'
                      : 'Add Customer Manually'}
              </h3>
              <p className="text-[11px] text-emerald-100 truncate">
                {step === 'contacts'
                  ? 'Select only the contacts you want to add'
                  : 'Saves directly to your business customer list'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[36px] min-w-[36px] rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Scrollable Sheet Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-4 space-y-4">
          {/* STEP 1: TWO CLEAR OPTIONS */}
          {step === 'choose' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-600">
                Choose how you would like to add a customer to this Sales Invoice:
              </p>

              <button
                type="button"
                onClick={resetManualForm}
                className="w-full min-h-[72px] p-4 rounded-xl border border-slate-200 hover:border-[#087C46] hover:bg-emerald-50/40 text-left flex items-center gap-3.5 transition cursor-pointer"
              >
                <div className="w-11 h-11 rounded-lg bg-emerald-50 text-[#087C46] flex items-center justify-center shrink-0">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-[#17251D]">Add Manually</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Enter customer name, mobile, WhatsApp, tax ID, opening balance &amp; credit limit
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSource('phone_contact');
                  setPickerNotice(null);
                  setStep('contacts');
                }}
                className="w-full min-h-[72px] p-4 rounded-xl border-2 border-[#087C46]/40 bg-emerald-50/40 hover:border-[#087C46] hover:bg-emerald-50 text-left flex items-center gap-3.5 transition cursor-pointer"
              >
                <div className="w-11 h-11 rounded-lg bg-[#087C46] text-white flex items-center justify-center shrink-0">
                  <BookUser className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-[#087C46]">Import from Phone Contacts</div>
                  <div className="text-xs text-slate-600 mt-0.5">
                    Pick individual contacts safely — never uploads your full address book
                  </div>
                </div>
              </button>

              <div className="flex items-start gap-2 text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <ShieldCheck className="w-4 h-4 text-[#087C46] shrink-0 mt-0.5" />
                <span>
                  Privacy first: BOOK GENIUS requests contact permission only when you tap Import from
                  Phone Contacts, and saves only the contacts you confirm.
                </span>
              </div>
            </div>
          )}

          {/* STEP 2: PHONE CONTACTS PICKER & GRACEFUL FALLBACK */}
          {step === 'contacts' && (
            <div className="space-y-3.5">
              {/* Primary Native/Browser Contact Picker Trigger */}
              <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#087C46]">{capability.label}</div>
                    <p className="text-[11px] text-slate-600 mt-0.5">{capability.description}</p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={pickingLoading}
                  onClick={handleImportFromPhoneContacts}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-lg bg-[#087C46] hover:bg-[#087C46] text-white font-bold text-sm flex items-center justify-center gap-2 transition disabled:opacity-60 cursor-pointer"
                >
                  <BookUser className="w-4 h-4" />
                  {pickingLoading ? 'Opening Phone Contacts...' : 'Import from Phone Contacts'}
                </button>
              </div>

              {pickerNotice && (
                <div
                  className={`text-xs rounded-lg px-3 py-2.5 border flex items-start gap-2 ${
                    pickerNotice.type === 'error'
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : pickerNotice.type === 'warning'
                        ? 'bg-amber-50 border-amber-200 text-amber-800'
                        : 'bg-emerald-50 border-emerald-200 text-[#087C46]'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{pickerNotice.text}</span>
                </div>
              )}

              {/* Picked Contacts Search & Multi/Single Selection List */}
              {pickedContacts.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden space-y-0">
                  <div className="p-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={contactSearch}
                        onChange={(e) => setContactSearch(e.target.value)}
                        placeholder="Search picked contacts..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md outline-none focus:border-[#087C46]"
                      />
                    </div>
                    <span className="text-[11px] font-semibold text-slate-600 whitespace-nowrap">
                      {selectedContactIds.length} selected
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {filteredPickedContacts.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500">
                        No contacts match &ldquo;{contactSearch}&rdquo;.
                      </div>
                    ) : (
                      filteredPickedContacts.map((contact) => {
                        const isChecked = selectedContactIds.includes(contact.tempId);
                        const primaryPhone = contact.selectedPhone || contact.phones[0] || '';
                        const dups = findDuplicateCustomers(
                          { phone: primaryPhone, email: contact.email },
                          existingCustomers
                        );
                        return (
                          <div
                            key={contact.tempId}
                            className="p-3 bg-white hover:bg-emerald-50/30 space-y-2"
                          >
                            <div className="flex items-start gap-2.5">
                              <button
                                type="button"
                                onClick={() => toggleContactSelection(contact.tempId)}
                                aria-label={`Select ${contact.name}`}
                                className="mt-0.5 text-[#087C46] cursor-pointer shrink-0"
                              >
                                {isChecked ? (
                                  <CheckSquare className="w-5 h-5" />
                                ) : (
                                  <Square className="w-5 h-5 text-slate-400" />
                                )}
                              </button>

                              <div className="min-w-0 flex-1">
                                <div className="text-sm font-semibold text-[#17251D] truncate">
                                  {contact.name}
                                </div>
                                <div className="text-xs text-slate-600 mt-0.5">
                                  {primaryPhone || 'No phone number'}
                                  {contact.email ? ` · ${contact.email}` : ''}
                                </div>

                                {contact.phones.length > 1 && (
                                  <div className="mt-1.5 flex items-center gap-1.5">
                                    <span className="text-[11px] text-slate-500">Number:</span>
                                    <select
                                      value={primaryPhone}
                                      onChange={(e) =>
                                        updatePickedContactPhone(contact.tempId, e.target.value)
                                      }
                                      className="text-[11px] border border-slate-300 rounded px-1.5 py-0.5 bg-white"
                                    >
                                      {contact.phones.map((p) => (
                                        <option key={p} value={p}>
                                          {p}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                )}

                                {dups.length > 0 && (
                                  <div className="mt-1.5 bg-amber-50 border border-amber-200 rounded px-2 py-1 flex items-center justify-between gap-2 text-[11px]">
                                    <span className="text-amber-800 truncate">
                                      Matches existing: <strong>{dups[0].customer.name}</strong>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => onSelectExistingCustomer(dups[0].customer)}
                                      className="font-bold text-[#087C46] hover:underline shrink-0 cursor-pointer"
                                    >
                                      Open Existing
                                    </button>
                                  </div>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => populateFormFromContact(contact)}
                                className="px-2.5 py-1.5 text-xs font-semibold text-[#087C46] border border-emerald-300 bg-emerald-50 rounded-md hover:bg-emerald-100 shrink-0 cursor-pointer"
                              >
                                Edit &amp; Save
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {selectedContactIds.length > 0 && (
                    <div className="p-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-600">
                        Duplicates are automatically protected from overwriting.
                      </span>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleBatchImportSelected}
                        className="px-3.5 py-2 text-xs font-bold bg-[#087C46] hover:bg-[#087C46] text-white rounded-lg disabled:opacity-50 shrink-0 cursor-pointer"
                      >
                        {saving
                          ? 'Importing...'
                          : `Confirm Import (${selectedContactIds.length})`}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Graceful Fallback: Copy & Paste / Upload .vcf / Switch to Manual */}
              <div className="border border-slate-200 rounded-xl p-3 space-y-2.5 bg-white">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setPasteBoxOpen((v) => !v)}
                    className="text-xs font-bold text-[#087C46] flex items-center gap-1.5 cursor-pointer"
                  >
                    <ClipboardPaste className="w-4 h-4" />
                    {pasteBoxOpen
                      ? 'Copy & Paste Contact Details'
                      : 'Or Copy & Paste Contact Details / .vcf Card'}
                  </button>

                  <input
                    ref={vcfInputRef}
                    type="file"
                    accept=".vcf,text/vcard"
                    onChange={handleVCardFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => vcfInputRef.current?.click()}
                    className="px-2.5 py-1 text-[11px] font-semibold border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                  >
                    <FileUp className="w-3.5 h-3.5 text-[#087C46]" />
                    Import .vcf
                  </button>
                </div>

                {pasteBoxOpen && (
                  <div className="space-y-2">
                    <textarea
                      rows={3}
                      value={pastedText}
                      onChange={(e) => setPastedText(e.target.value)}
                      placeholder={
                        'Paste contact name, phone, email, or address (or vCard text), e.g.\nBilal Traders\n+92 300 1234567\nbilal@example.com'
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs outline-none focus:border-[#087C46]"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={resetManualForm}
                        className="text-xs font-semibold text-slate-600 hover:text-[#087C46] underline cursor-pointer"
                      >
                        Switch to Add Manually
                      </button>
                      <button
                        type="button"
                        disabled={!pastedText.trim()}
                        onClick={handleParsePastedContacts}
                        className="px-3 py-1.5 text-xs font-bold bg-[#087C46] text-white rounded-md disabled:opacity-50 cursor-pointer"
                      >
                        Extract Contact
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 3: MANUAL ENTRY OR REVIEW CONTACT BEFORE SAVING */}
          {(step === 'manual' || step === 'review_contact') && (
            <form id="hisabpro-add-customer-form" onSubmit={handleSaveSingleCustomer} className="space-y-3">
              {source === 'phone_contact' && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs text-[#087C46]">
                  <span className="font-medium">
                    Pre-filled from Phone Contact — review and edit details before saving.
                  </span>
                  <button
                    type="button"
                    onClick={() => setStep('contacts')}
                    className="font-bold underline shrink-0 cursor-pointer"
                  >
                    Pick Another
                  </button>
                </div>
              )}

              {formError && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-3 py-2 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Duplicate Customer Detection Alert */}
              {duplicateMatches.length > 0 && (
                <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Duplicate Customer Detected ({duplicateMatches.length})</span>
                  </div>
                  <div className="space-y-1.5">
                    {duplicateMatches.map(({ customer, reasons }) => (
                      <div
                        key={customer.id}
                        className="bg-white border border-amber-200 rounded-lg p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {customer.name}
                          </div>
                          <div className="text-[11px] text-slate-600 truncate">
                            {[customer.phone, customer.email].filter(Boolean).join(' · ')}
                          </div>
                          <div className="text-[10px] text-amber-700 font-medium mt-0.5">
                            Matched by {reasons.join(', ')} · Bal: {currency}{' '}
                            {formatNumber(customer.displayBalance)} {customer.balanceSide}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectExistingCustomer(customer)}
                          className="px-3 py-1.5 text-xs font-bold bg-[#087C46] text-white rounded-lg hover:bg-[#087C46] flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          Open Existing
                        </button>
                      </div>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-amber-900 cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={confirmDuplicateOverride}
                      onChange={(e) => setConfirmDuplicateOverride(e.target.checked)}
                      className="rounded border-amber-400"
                    />
                    <span>Create as a separate customer record anyway (do not merge)</span>
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Full name or contact person"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#087C46]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">
                    Mobile Number *
                  </label>
                  <input
                    type="tel"
                    inputMode="tel"
                    required
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      setConfirmDuplicateOverride(false);
                    }}
                    placeholder="+92 300 1234567"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#087C46]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-[#087C46]">WhatsApp Number</label>
                    <label className="flex items-center gap-1 text-[10px] text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={whatsappSameAsMobile}
                        onChange={(e) => setWhatsappSameAsMobile(e.target.checked)}
                      />
                      Same as Mobile
                    </label>
                  </div>
                  <input
                    type="tel"
                    inputMode="tel"
                    disabled={whatsappSameAsMobile}
                    value={whatsappSameAsMobile ? phone : whatsappNumber}
                    onChange={(e) => {
                      setWhatsappNumber(e.target.value);
                      setConfirmDuplicateOverride(false);
                    }}
                    placeholder="WhatsApp number"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#087C46] disabled:bg-slate-50 disabled:text-slate-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">Email</label>
                  <input
                    type="email"
                    inputMode="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setConfirmDuplicateOverride(false);
                    }}
                    placeholder="customer@company.com"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#087C46]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">
                    Business Name
                  </label>
                  <input
                    type="text"
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="Company / Shop name"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#087C46]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">Address</label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street / Shop / Office address"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#087C46]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">City</label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="e.g. Lahore / Dubai"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#087C46]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">Country</label>
                  <input
                    type="text"
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    placeholder="Country"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#087C46]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">
                    Tax Registration No.
                  </label>
                  <input
                    type="text"
                    value={taxNumber}
                    onChange={(e) => setTaxNumber(e.target.value)}
                    placeholder="NTN / VAT / TRN / GST"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#087C46]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">
                    Payment Terms
                  </label>
                  <select
                    value={paymentTerms}
                    onChange={(e) => setPaymentTerms(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white outline-none focus:border-[#087C46]"
                  >
                    {PAYMENT_TERMS_OPTIONS.map((term) => (
                      <option key={term} value={term}>
                        {term}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">
                    Opening Balance ({currency})
                  </label>
                  <NumericInput
                    min={0}
                    value={openingBalance}
                    onValueChange={(raw) => setOpeningBalance(raw)}
                    placeholder="0"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-num outline-none focus:border-[#087C46]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">
                    Credit Limit ({currency})
                  </label>
                  <NumericInput
                    min={0}
                    value={creditLimit}
                    onValueChange={(raw) => setCreditLimit(raw)}
                    placeholder="0"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-num outline-none focus:border-[#087C46]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">
                    Customer Group / Category
                  </label>
                  <input
                    type="text"
                    list="hisabpro-customer-groups"
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder="e.g., Retail, Wholesale, VIP, Corporate"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#087C46]"
                  />
                  <datalist id="hisabpro-customer-groups">
                    <option value="Retail" />
                    <option value="Wholesale" />
                    <option value="VIP" />
                    <option value="Corporate" />
                    <option value="Distributor" />
                  </datalist>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">Notes</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Internal customer notes..."
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#087C46]"
                  />
                </div>
              </div>
            </form>
          )}
        </div>

        {/* Fixed Bottom Sheet Action Bar */}
        <footer className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 cursor-pointer"
          >
            Cancel
          </button>

          {step === 'choose' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={resetManualForm}
                className="min-h-[44px] px-3.5 py-2 rounded-lg border border-[#087C46] text-[#087C46] bg-white text-xs font-bold hover:bg-emerald-50 cursor-pointer"
              >
                Add Manually
              </button>
              <button
                type="button"
                onClick={() => {
                  setSource('phone_contact');
                  setStep('contacts');
                }}
                className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#087C46] text-white text-xs font-bold hover:bg-[#087C46] cursor-pointer"
              >
                Import from Contacts
              </button>
            </div>
          )}

          {step === 'contacts' && (
            <button
              type="button"
              onClick={resetManualForm}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-[#087C46] text-[#087C46] bg-white text-xs font-bold hover:bg-emerald-50 cursor-pointer"
            >
              Add Manually Instead
            </button>
          )}

          {(step === 'manual' || step === 'review_contact') && (
            <button
              type="submit"
              form="hisabpro-add-customer-form"
              disabled={saving}
              className="min-h-[44px] px-5 py-2 rounded-lg bg-[#087C46] hover:bg-[#087C46] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save & Select Customer'}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
};
