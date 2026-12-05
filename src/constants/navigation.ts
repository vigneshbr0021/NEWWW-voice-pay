import { AuthenticatedRoute } from '../types/auth';
import { PlaceholderFeatureMeta } from '../types/dashboard';

export interface NavMenuItem {
  id: AuthenticatedRoute;
  label: string;
}

export const AUTH_NAV_ITEMS: NavMenuItem[] = [
  { id: 'home', label: 'Home' },
  { id: 'wallet', label: 'My Wallet' },
  { id: 'contacts', label: 'Contacts' },
  { id: 'transactions', label: 'Transaction History' },
  { id: 'shield', label: 'VoicePay Shield' },
  { id: 'blockchain', label: 'Blockchain Verification' },
  { id: 'security', label: 'Security Centre' },
  { id: 'profile', label: 'My Profile' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'settings', label: 'Settings' },
  { id: 'help', label: 'Help and Support' },
];

export const PLACEHOLDER_FEATURES: Record<
  Exclude<AuthenticatedRoute, 'home' | 'profile' | 'enroll-biometric' | 'security'>,
  PlaceholderFeatureMeta
> = {
  wallet: {
    route: 'wallet',
    title: 'My Wallet',
    subtitle: 'INR digital wallet management',
    description:
      'View your VoicePay INR wallet balance, link bank accounts, add money, and manage payment limits from one clear overview.',
    stageNotice:
      'Wallet balances and INR funding controls will be implemented in the dedicated Wallet development stage. No balances are shown yet.',
  },
  contacts: {
    route: 'contacts',
    title: 'Contacts',
    subtitle: 'Verified payment recipients',
    description:
      'Manage trusted payees and favourite contacts so VoicePay can recognize who you want to pay when you speak a command.',
    stageNotice:
      'Contact management and payee matching will be implemented in its upcoming development stage.',
  },
  transactions: {
    route: 'transactions',
    title: 'Transaction History',
    subtitle: 'Receipts and payment records',
    description:
      'Review completed INR transfers, filter by date or contact, inspect verification details, and download payment receipts.',
    stageNotice:
      'Transaction history will be populated once real payment flows and backend persistence are implemented in a later stage.',
  },
  shield: {
    route: 'shield',
    title: 'VoicePay Shield',
    subtitle: 'Check before you click — fraud and link protection',
    description:
      'Analyze suspicious URLs, SMS, WhatsApp, Telegram, LinkedIn, email messages, and QR codes before opening links or transferring money.',
    stageNotice:
      'VoicePay Shield is active. Inspect suspicious links, messages, and QR payloads safely.',
  },
  blockchain: {
    route: 'blockchain',
    title: 'Blockchain Verification',
    subtitle: 'EVM on-chain anchoring and commitment verification',
    description:
      'Inspect live EVM network status, gas estimates, smart contract deployment, and on-chain cryptographic transaction verification.',
    stageNotice:
      'Connect your local Hardhat node or configured EVM testnet via the Python FastAPI backend.',
  },
  notifications: {
    route: 'notifications',
    title: 'Notifications',
    subtitle: 'Account and payment alerts',
    description:
      'Receive real-time confirmation alerts, security notices, and verification updates for your VoicePay account.',
    stageNotice:
      'Automated payment and security alerts will be connected in a future development stage. Only your Stage 2 welcome notice is shown here.',
  },
  settings: {
    route: 'settings',
    title: 'Settings',
    subtitle: 'Security and voice preferences',
    description:
      'Configure voice recognition language, confirmation prompts, transaction PIN security, and notification preferences.',
    stageNotice:
      'Account, voice, and security settings will be implemented in their respective development stage.',
  },
  help: {
    route: 'help',
    title: 'Help and Support',
    subtitle: 'Guides and customer assistance',
    description:
      'Find answers on voice payments, account protection, reporting unauthorized activity, and contacting VoicePay support.',
    stageNotice:
      'Help centre articles and support request workflows will be implemented in a later development stage.',
  },
};

export function getUserInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'VP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function getFirstName(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0];
  return first || fullName.trim();
}

export function getTimeOfDayGreeting(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
