import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Loader2,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { getUserInitials } from '../../constants/navigation';
import { contactsService } from '../../services/contacts/contactsService';
import { VoicePayUser } from '../../types/auth';
import { VoicePayContact } from '../../types/profile';
import { FeedbackBanner } from '../FeedbackBanner';
import { ContactDetailsScreen } from './ContactDetailsScreen';

interface ContactsScreenProps {
  user: VoicePayUser;
  onBackToHome: () => void;
  onStartSendMoney: (contact: VoicePayContact) => void;
}

export function ContactsScreen({
  user,
  onBackToHome,
  onStartSendMoney,
}: ContactsScreenProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [contacts, setContacts] = useState<VoicePayContact[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedContact, setSelectedContact] = useState<VoicePayContact | null>(null);

  useEffect(() => {
    let active = true;
    setIsLoading(true);

    contactsService
      .getContacts(user.id, searchQuery)
      .then((results) => {
        if (active) setContacts(results);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user.id, searchQuery]);

  if (selectedContact) {
    return (
      <ContactDetailsScreen
        ownerUserId={user.id}
        contact={selectedContact}
        onBackToContacts={() => setSelectedContact(null)}
        onStartSendMoney={onStartSendMoney}
      />
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToHome}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Home</span>
        </button>

        <span className="text-xs font-semibold text-[#102342]/70 dark:text-[#F3E4C6]/72 tabular-nums">
          {isLoading
            ? 'Searching…'
            : `${contacts.length} ${contacts.length === 1 ? 'contact' : 'contacts'}`}
        </span>
      </div>

      {/* Screen Title & Search Card */}
      <section
        aria-label="Search registered VoicePay contacts"
        className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/16 p-5 sm:p-7 space-y-5 shadow-xs"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
              VoicePay Registered Directory
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#102342] dark:text-[#F3E4C6]">
              My Contacts
            </h1>
            <p className="text-sm text-[#102342]/75 dark:text-[#F3E4C6]/78">
              Search registered development VoicePay members by full name, partial name,
              mobile number, or wallet ID.
            </p>
          </div>
          <span className="w-11 h-11 rounded-2xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" aria-hidden="true" />
          </span>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search
            className="w-4.5 h-4.5 text-[#102342]/55 dark:text-[#F3E4C6]/55 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, mobile (+91 / digits), or wallet ID…"
            aria-label="Search registered VoicePay contacts"
            className="w-full min-h-[48px] pl-11 pr-12 rounded-2xl bg-[#F3E4C6]/70 dark:bg-[#0A1628]/80 border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6] placeholder:text-[#102342]/50 dark:placeholder:text-[#F3E4C6]/45 focus:outline-none focus:border-[#102342] dark:focus:border-[#FFB020]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#102342]/65 dark:text-[#F3E4C6]/70 hover:text-[#102342] dark:hover:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 absolute right-1 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Development Directory & Privacy Notice */}
        <FeedbackBanner tone="demo" title="Development contacts dataset · Privacy protected">
          Showing fictional development VoicePay members for testing. VoicePay never accesses
          or uploads your device phone contacts.
        </FeedbackBanner>

        {/* Contact List / Loading / Empty State */}
        {isLoading ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-center">
            <Loader2 className="w-6 h-6 text-[#102342] animate-spin" aria-hidden="true" />
            <p className="text-sm font-medium text-[#102342]/70">
              Searching registered VoicePay members…
            </p>
          </div>
        ) : contacts.length === 0 ? (
          <div className="rounded-2xl bg-[#F3E4C6]/65 border border-[#102342]/12 p-7 text-center space-y-3">
            <p className="text-base font-bold text-[#102342]">No matching contacts found</p>
            <p className="text-xs sm:text-sm text-[#102342]/75 max-w-md mx-auto leading-relaxed">
              No registered development VoicePay members matched &ldquo;{searchQuery.trim()}
              &rdquo;. Try searching by another name (such as Rahul, Priya, Amit, or Sneha),
              mobile digits, or clear the search filter.
            </p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="min-h-[44px] px-4 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] text-xs font-semibold cursor-pointer"
              >
                Clear Search
              </button>
            )}
          </div>
        ) : (
          <ul aria-label="Registered VoicePay contacts" className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12">
            {contacts.map((contact) => {
              const initials = getUserInitials(contact.contact_name);
              return (
                <li key={contact.contact_id} className="py-1.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => setSelectedContact(contact)}
                    className="w-full min-h-[68px] px-3 py-3 rounded-2xl hover:bg-[#F3E4C6]/80 dark:hover:bg-[#172E54] active:scale-[0.995] flex items-center justify-between gap-3 text-left transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#FFB020]"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span
                        aria-hidden="true"
                        className="w-12 h-12 rounded-2xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] font-bold text-sm flex items-center justify-center shrink-0"
                        style={{ fontFamily: 'var(--font-display)' }}
                      >
                        {initials}
                      </span>

                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm sm:text-base font-bold text-[#102342] dark:text-[#F3E4C6] truncate">
                          {contact.contact_name}
                        </p>
                        <p
                          className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75 tabular-nums truncate"
                          style={{ fontFamily: 'var(--font-mono)' }}
                        >
                          {contact.masked_mobile}
                        </p>
                        <p className="text-xs text-[#102342]/65 dark:text-[#F3E4C6]/68 truncate inline-flex items-center gap-1.5">
                          <ShieldCheck
                            className="w-3.5 h-3.5 text-[#C47F05] dark:text-[#FFB020] shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            {contact.wallet_id
                              ? `Dev Wallet: ${contact.wallet_id}`
                              : 'Registered dev member · Wallet not issued'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <ChevronRight
                      className="w-5 h-5 text-[#102342]/45 dark:text-[#F3E4C6]/55 shrink-0"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </motion.div>
  );
}
