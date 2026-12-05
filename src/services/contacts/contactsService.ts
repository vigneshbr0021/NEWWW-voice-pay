import {
  ContactTransactionFilter,
  ContactTransactionItem,
  ShareableContactFields,
  VoicePayContact,
} from '../../types/profile';
import { DevContact } from '../../types/voice';
import { sanitizeMobileDigits } from '../../utils/validation';
import { paymentProcessor } from '../payment/devPaymentProcessor';
import { DEVELOPMENT_CONTACTS } from '../voice/recipientMatcher';

/**
 * STAGE 5 API-READY CONTACTS SERVICE
 * ----------------------------------
 * Clearly marked fictional development contacts dataset aligned with
 * Stage 3/4 recipient matching. Never accesses device/phone contacts and
 * never fabricates real user details, blockchain addresses, or transaction history.
 *
 * Planned FastAPI endpoints:
 * - GET /contacts
 * - GET /contacts/{contact_id}
 * - GET /contacts/{contact_id}/transactions
 */
export const CONTACTS_API_ENDPOINTS = {
  listContacts: 'GET /contacts',
  getContact: 'GET /contacts/{contact_id}',
  getContactTransactions: 'GET /contacts/{contact_id}/transactions',
  plannedBackend: 'Python FastAPI + Pydantic (not yet connected in Stage 5)',
} as const;

interface InternalDevContactRecord {
  contact: VoicePayContact;
  rawMobileDigits: string;
  devContact: DevContact;
}

const DEV_WALLET_METADATA: Record<
  string,
  {
    walletId: string | null;
    verificationStatus: 'DEMO_VERIFIED' | 'UNVERIFIED_DEV';
  }
> = {
  dev_contact_rahul_kumar: {
    walletId: 'dev.rahulkumar@voicepay',
    verificationStatus: 'DEMO_VERIFIED',
  },
  dev_contact_rahul_sharma: {
    walletId: 'dev.rahulsharma@voicepay',
    verificationStatus: 'DEMO_VERIFIED',
  },
  dev_contact_priya_nair: {
    walletId: 'dev.priyanair@voicepay',
    verificationStatus: 'DEMO_VERIFIED',
  },
  dev_contact_amit_kumar: {
    walletId: null,
    verificationStatus: 'UNVERIFIED_DEV',
  },
  dev_contact_sneha_rao: {
    walletId: 'dev.sneharao@voicepay',
    verificationStatus: 'DEMO_VERIFIED',
  },
};

function buildDevelopmentDirectory(): InternalDevContactRecord[] {
  return DEVELOPMENT_CONTACTS.map((devContact) => {
    const meta = DEV_WALLET_METADATA[devContact.id] ?? {
      walletId: null,
      verificationStatus: 'UNVERIFIED_DEV' as const,
    };

    const contact: VoicePayContact = {
      contact_id: devContact.id,
      user_id: `vp_dev_member_${devContact.id.replace('dev_contact_', '')}`,
      contact_name: devContact.fullName,
      country_code: devContact.countryCode,
      masked_mobile: devContact.maskedMobile,
      wallet_id: meta.walletId,
      // Never fabricate real-looking blockchain addresses in Stage 5
      public_blockchain_address: null,
      profile_image: null,
      registration_status: 'REGISTERED_DEV_MEMBER',
      verification_status: meta.verificationStatus,
      isDevelopmentContact: true,
    };

    return {
      contact,
      rawMobileDigits: sanitizeMobileDigits(devContact.mobileNumber),
      devContact,
    };
  });
}

function normalizePhoneSearchDigits(rawQuery: string): string {
  const digits = sanitizeMobileDigits(rawQuery);
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function matchesContactSearch(
  record: InternalDevContactRecord,
  rawQuery: string,
): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return true;

  const lowerQuery = trimmed.toLowerCase().replace(/\s+/g, ' ');
  const fullNameLower = record.contact.contact_name.toLowerCase();

  // 1. Full or partial name match (case-insensitive)
  if (fullNameLower.includes(lowerQuery)) {
    return true;
  }

  // Token prefix matching for multi-word queries (e.g. "r sh" -> "Rahul Sharma")
  const queryTokens = lowerQuery.split(' ').filter(Boolean);
  const nameTokens = fullNameLower.split(' ');
  if (
    queryTokens.length > 1 &&
    queryTokens.every((qToken) => nameTokens.some((nToken) => nToken.startsWith(qToken)))
  ) {
    return true;
  }

  // 2. Wallet ID match (when available)
  if (
    record.contact.wallet_id &&
    record.contact.wallet_id.toLowerCase().includes(lowerQuery)
  ) {
    return true;
  }

  // 3. Normalized mobile number match (handles spaces, hyphens, +91 / 91 / leading 0)
  const hasLetters = /[a-z]/i.test(trimmed);
  if (!hasLetters) {
    const normalizedQueryDigits = normalizePhoneSearchDigits(trimmed);
    const fullNumberWithCountry = `91${record.rawMobileDigits}`;

    if (normalizedQueryDigits.length >= 3) {
      if (
        record.rawMobileDigits.includes(normalizedQueryDigits) ||
        fullNumberWithCountry.includes(sanitizeMobileDigits(trimmed))
      ) {
        return true;
      }
    }
  }

  return false;
}

export function buildSharedContactPayload(
  contact: VoicePayContact,
  selection: ShareableContactFields,
): { title: string; text: string; selectedCount: number } {
  const lines: string[] = [];

  if (selection.includeName) {
    lines.push(`Name: ${contact.contact_name}`);
  }
  if (selection.includeVoicePayId) {
    lines.push(`VoicePay Dev Member ID: ${contact.user_id}`);
  }
  if (selection.includeWalletId && contact.wallet_id) {
    lines.push(`Development Wallet ID: ${contact.wallet_id}`);
  }
  if (selection.includePublicBlockchainAddress && contact.public_blockchain_address) {
    lines.push(`Public Blockchain Address: ${contact.public_blockchain_address}`);
  }

  const header = 'VoicePay Contact Details (Development Directory)';
  const footer = 'Shared with explicit user consent. Private account details excluded.';

  return {
    title: `VoicePay Contact: ${contact.contact_name}`,
    text: lines.length > 0 ? [header, ...lines, footer].join('\n') : '',
    selectedCount: lines.length,
  };
}

export interface IContactsService {
  readonly adapterName: string;
  readonly isDevelopmentSimulation: boolean;

  getContacts(ownerUserId: string, query?: string): Promise<VoicePayContact[]>;
  getContactById(
    ownerUserId: string,
    contactId: string,
  ): Promise<VoicePayContact | null>;
  getContactTransactions(
    ownerUserId: string,
    contactId: string,
    filter?: ContactTransactionFilter,
  ): Promise<ContactTransactionItem[]>;
  toDevContact(contactId: string): DevContact | null;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

export class DevContactsService implements IContactsService {
  readonly adapterName = 'Stage 5 Development Contacts Service';
  readonly isDevelopmentSimulation = true;

  private readonly directory: InternalDevContactRecord[] = buildDevelopmentDirectory();

  async getContacts(ownerUserId: string, query = ''): Promise<VoicePayContact[]> {
    if (!ownerUserId) {
      return [];
    }
    await wait(110);
    return this.directory
      .filter((record) => matchesContactSearch(record, query))
      .map((record) => ({ ...record.contact }));
  }

  async getContactById(
    ownerUserId: string,
    contactId: string,
  ): Promise<VoicePayContact | null> {
    if (!ownerUserId || !contactId) {
      return null;
    }
    await wait(80);
    const found = this.directory.find((r) => r.contact.contact_id === contactId);
    return found ? { ...found.contact } : null;
  }

  async getContactTransactions(
    ownerUserId: string,
    contactId: string,
    filter: ContactTransactionFilter = { direction: 'ALL', dateRange: 'ALL' },
  ): Promise<ContactTransactionItem[]> {
    if (!ownerUserId || !contactId) {
      return [];
    }
    await wait(90);

    const now = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

    // Strictly isolate transactions belonging to the authenticated user & selected contact
    const matchingRecords = paymentProcessor
      .getDemoTransactions()
      .filter(
        (tx) =>
          tx.senderUserId === ownerUserId &&
          tx.recipientId === contactId,
      )
      .map<ContactTransactionItem>((tx) => ({
        transactionId: tx.transactionId,
        intentId: tx.intentId,
        contactId,
        contactName: tx.recipientName,
        direction: 'OUTGOING',
        amount: tx.amount,
        currency: tx.currency,
        note: tx.note,
        paymentMode: tx.paymentMode,
        status: tx.status,
        demoLabel: tx.demoLabel,
        createdAt: tx.createdAt,
      }));

    return matchingRecords
      .filter((item) => {
        if (filter.direction !== 'ALL' && item.direction !== filter.direction) {
          return false;
        }
        if (filter.dateRange !== 'ALL') {
          const createdMs = new Date(item.createdAt).getTime();
          if (Number.isNaN(createdMs)) return false;
          const ageMs = now - createdMs;
          if (filter.dateRange === 'LAST_7_DAYS' && ageMs > sevenDaysMs) return false;
          if (filter.dateRange === 'LAST_30_DAYS' && ageMs > thirtyDaysMs) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
  }

  toDevContact(contactId: string): DevContact | null {
    const found = this.directory.find((r) => r.contact.contact_id === contactId);
    return found ? { ...found.devContact } : null;
  }
}

export const contactsService: IContactsService = new DevContactsService();
