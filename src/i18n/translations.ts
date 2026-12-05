import { AppLanguage } from '../types/settings';

export const LANGUAGE_OPTIONS: ReadonlyArray<{
  code: AppLanguage;
  nativeLabel: string;
  englishLabel: string;
}> = [
  { code: 'en', nativeLabel: 'English', englishLabel: 'English' },
  { code: 'hi', nativeLabel: 'हिन्दी', englishLabel: 'Hindi' },
  { code: 'kn', nativeLabel: 'ಕನ್ನಡ', englishLabel: 'Kannada' },
];

const EN_STRINGS = {
  // Navigation & Global
  'nav.home': 'Home',
  'nav.wallet': 'My Wallet',
  'nav.contacts': 'Contacts',
  'nav.transactions': 'Transaction History',
  'nav.shield': 'VoicePay Shield',
  'nav.blockchain': 'Blockchain Verification',
  'nav.security': 'Security Centre',
  'nav.profile': 'My Profile',
  'nav.notifications': 'Notifications',
  'nav.settings': 'Settings',
  'nav.help': 'Help and Support',
  'nav.logout': 'Logout',
  'nav.loggingOut': 'Logging out…',
  'nav.backToHome': 'Back to Home',
  'nav.backToSettings': 'Back to Settings',
  'nav.openMenu': 'Open navigation menu',
  'nav.closeMenu': 'Close navigation menu',

  // Greetings & Home
  'greeting.morning': 'Good morning',
  'greeting.afternoon': 'Good afternoon',
  'greeting.evening': 'Good evening',
  'home.subtitle': 'What would you like to do today?',
  'home.helpTooltip': 'Need help with voice payments?',

  // Wallet & Transactions labels
  'wallet.title': 'VoicePay Wallet',
  'wallet.availableBalance': 'Available Balance (INR)',
  'wallet.hideBalance': 'Hide Balance',
  'wallet.showBalance': 'Show Balance',
  'wallet.addMoney': 'Add Money',
  'wallet.sendMoney': 'Send Money',
  'wallet.receiveMoney': 'Receive Money',
  'wallet.qrPayment': 'QR Payment',
  'transactions.title': 'Transaction History',
  'transactions.searchPlaceholder': 'Search by name, transaction ID, reference, or note…',
  'transactions.sensitiveHidden': 'Sensitive details hidden by Privacy Settings',

  // Settings Dashboard
  'settings.title': 'Settings',
  'settings.subtitle': 'Manage preferences, appearance, security, devices, and support.',
  'settings.demoBadge': 'Stage 8 · Local Preferences & Demo Controls',
  'settings.section.account': 'Account Preferences',
  'settings.section.accountDesc': 'Language preferences and core account shortcuts',
  'settings.section.appearance': 'Appearance',
  'settings.section.appearanceDesc': 'Light mode, Dark mode, or System default',
  'settings.section.notifications': 'Notifications',
  'settings.section.notificationsDesc': 'Choose payment, sync, and security alert controls',
  'settings.section.privacy': 'Privacy & Security',
  'settings.section.privacyDesc': 'Session lock, timeout, balance visibility, and activity',
  'settings.section.authentication': 'Authentication',
  'settings.section.authenticationDesc': 'Passkeys, private emoji sequence, and ₹2,000+ protection',
  'settings.section.devices': 'Device Management',
  'settings.section.devicesDesc': 'View registered demo devices (max 2) and revoke access',
  'settings.section.offline': 'Offline Payment Preferences',
  'settings.section.offlineDesc': 'Sync controls, pending offline records, and reserved pool',
  'settings.section.help': 'Help & Support',
  'settings.section.helpDesc': 'FAQs, guides, demo support chat, and report a problem',
  'settings.section.about': 'About VoicePay',
  'settings.section.aboutDesc': 'Version, product overview, privacy, and terms',
  'settings.section.logout': 'Logout',
  'settings.section.logoutDesc': 'End your current session while keeping your account data safe',

  // Language & Appearance
  'account.languageTitle': 'Interface Language',
  'account.languageDesc': 'Updates supported labels, menus, buttons, and settings. User names, transaction IDs, and wallet IDs remain unchanged.',
  'account.savedNotice': 'Language preference saved across refreshes.',
  'appearance.title': 'Theme Mode',
  'appearance.light': 'Light Mode',
  'appearance.lightDesc': 'Warm Linen canvas with high-contrast Navy cards and Amber actions',
  'appearance.dark': 'Dark Mode',
  'appearance.darkDesc': 'Deep Midnight Navy surfaces with readable Linen typography',
  'appearance.system': 'System Default',
  'appearance.systemDesc': 'Automatically follows your device or browser appearance setting',

  // Logout Dialog
  'logout.dialogTitle': 'Log out of VoicePay?',
  'logout.dialogBody': 'Ending your current session will return you to the Welcome screen. Your wallet records, transaction history, profile details, and saved preferences will be preserved.',
  'logout.cancel': 'Cancel',
  'logout.confirm': 'Confirm Logout',

  // Common
  'common.enabled': 'Enabled',
  'common.disabled': 'Disabled',
  'common.save': 'Save',
  'common.cancel': 'Cancel',
  'common.confirm': 'Confirm',
  'common.help': 'Help',
} as const;

export type TranslationKey = keyof typeof EN_STRINGS;

const HI_STRINGS: Partial<Record<TranslationKey, string>> = {
  'nav.home': 'होम',
  'nav.wallet': 'मेरा वॉलेट',
  'nav.contacts': 'संपर्क',
  'nav.transactions': 'लेन-देन इतिहास',
  'nav.shield': 'VoicePay शील्ड',
  'nav.blockchain': 'ब्लॉकचेन सत्यापन',
  'nav.security': 'सुरक्षा केंद्र',
  'nav.profile': 'मेरी प्रोफ़ाइल',
  'nav.notifications': 'सूचनाएं',
  'nav.settings': 'सेटिंग्स',
  'nav.help': 'सहायता और समर्थन',
  'nav.logout': 'लॉग आउट',
  'nav.loggingOut': 'लॉग आउट हो रहा है…',
  'nav.backToHome': 'होम पर वापस जाएं',
  'nav.backToSettings': 'सेटिंग्स पर वापस जाएं',
  'nav.openMenu': 'नेविगेशन मेनू खोलें',
  'nav.closeMenu': 'नेविगेशन मेनू बंद करें',

  'greeting.morning': 'सुप्रभात',
  'greeting.afternoon': 'नमस्कार',
  'greeting.evening': 'शुभ संध्या',
  'home.subtitle': 'आज आप क्या करना चाहेंगे?',
  'home.helpTooltip': 'वॉइस भुगतान में सहायता चाहिए?',

  'wallet.title': 'VoicePay वॉलेट',
  'wallet.availableBalance': 'उपलब्ध बैलेंस (INR)',
  'wallet.hideBalance': 'बैलेंस छिपाएं',
  'wallet.showBalance': 'बैलेंस दिखाएं',
  'wallet.addMoney': 'पैसे जोड़ें',
  'wallet.sendMoney': 'पैसे भेजें',
  'wallet.receiveMoney': 'पैसे प्राप्त करें',
  'wallet.qrPayment': 'QR भुगतान',
  'transactions.title': 'लेन-देन इतिहास',
  'transactions.searchPlaceholder': 'नाम, लेन-देन ID, रेफरेंस या नोट से खोजें…',
  'transactions.sensitiveHidden': 'गोपनीयता सेटिंग्स द्वारा संवेदनशील विवरण छिपाए गए हैं',

  'settings.title': 'सेटिंग्स',
  'settings.subtitle': 'भाषा, थीम, सूचनाएं, सुरक्षा, डिवाइस और सहायता प्रबंधित करें।',
  'settings.demoBadge': 'चरण 8 · स्थानीय प्राथमिकताएं और डेमो नियंत्रण',
  'settings.section.account': 'खाता प्राथमिकताएं',
  'settings.section.accountDesc': 'भाषा विकल्प और मुख्य खाता शॉर्टकट',
  'settings.section.appearance': 'दिखावट (थीम)',
  'settings.section.appearanceDesc': 'लाइट मोड, डार्क मोड या सिस्टम डिफ़ॉल्ट',
  'settings.section.notifications': 'सूचनाएं',
  'settings.section.notificationsDesc': 'भुगतान, सिंक और सुरक्षा अलर्ट नियंत्रित करें',
  'settings.section.privacy': 'गोपनीयता और सुरक्षा',
  'settings.section.privacyDesc': 'सत्र लॉक, टाइमआउट, बैलेंस दृश्यता और गतिविधि',
  'settings.section.authentication': 'प्रमाणीकरण',
  'settings.section.authenticationDesc': 'पासकी, निजी इमोजी क्रम और ₹2,000+ सुरक्षा',
  'settings.section.devices': 'डिवाइस प्रबंधन',
  'settings.section.devicesDesc': 'पंजीकृत डेमो डिवाइस (अधिकतम 2) देखें और हटाएं',
  'settings.section.offline': 'ऑफ़लाइन भुगतान प्राथमिकताएं',
  'settings.section.offlineDesc': 'सिंक नियंत्रण, लंबित ऑफ़लाइन रिकॉर्ड और आरक्षित राशि',
  'settings.section.help': 'सहायता और समर्थन',
  'settings.section.helpDesc': 'अक्सर पूछे जाने वाले प्रश्न, गाइड, डेमो चैट और समस्या रिपोर्ट',
  'settings.section.about': 'VoicePay के बारे में',
  'settings.section.aboutDesc': 'संस्करण, उत्पाद विवरण, गोपनीयता और शर्तें',
  'settings.section.logout': 'लॉग आउट',
  'settings.section.logoutDesc': 'अपने खाते का डेटा सुरक्षित रखते हुए वर्तमान सत्र समाप्त करें',

  'account.languageTitle': 'इंटरफ़ेस भाषा',
  'account.languageDesc': 'समर्थित लेबल, मेनू, बटन और सेटिंग्स को अपडेट करता है। उपयोगकर्ता नाम, लेन-देन ID और वॉलेट ID अपरिवर्तित रहते हैं।',
  'account.savedNotice': 'भाषा प्राथमिकता सहेजी गई है।',
  'appearance.title': 'थीम मोड',
  'appearance.light': 'लाइट मोड',
  'appearance.lightDesc': 'स्पष्ट नेवी कार्ड और एम्बर बटन के साथ हल्का लिनन बैकग्राउंड',
  'appearance.dark': 'डार्क मोड',
  'appearance.darkDesc': 'पठनीय लिनन टेक्स्ट के साथ गहरा मिडनाइट नेवी इंटरफ़ेस',
  'appearance.system': 'सिस्टम डिफ़ॉल्ट',
  'appearance.systemDesc': 'स्वतः आपके डिवाइस या ब्राउज़र की थीम का पालन करता है',

  'logout.dialogTitle': 'क्या आप VoicePay से लॉग आउट करना चाहते हैं?',
  'logout.dialogBody': 'वर्तमान सत्र समाप्त करने से आप स्वागत स्क्रीन पर लौट जाएंगे। आपके वॉलेट रिकॉर्ड, लेन-देन इतिहास, प्रोफ़ाइल और सेटिंग्स सुरक्षित रहेंगे।',
  'logout.cancel': 'रद्द करें',
  'logout.confirm': 'लॉग आउट की पुष्टि करें',

  'common.enabled': 'सक्रिय',
  'common.disabled': 'निष्क्रिय',
  'common.save': 'सहेजें',
  'common.cancel': 'रद्द करें',
  'common.confirm': 'पुष्टि करें',
  'common.help': 'सहायता',
};

const KN_STRINGS: Partial<Record<TranslationKey, string>> = {
  'nav.home': 'ಮುಖಪುಟ',
  'nav.wallet': 'ನನ್ನ ವಾಲೆಟ್',
  'nav.contacts': 'ಸಂಪರ್ಕಗಳು',
  'nav.transactions': 'ವಹಿವಾಟು ಇತಿಹಾಸ',
  'nav.shield': 'VoicePay ಶೀಲ್ಡ್',
  'nav.blockchain': 'ಬ್ಲಾಕ್‌ಚೈನ್ ಪರಿಶೀಲನೆ',
  'nav.security': 'ಭದ್ರತಾ ಕೇಂದ್ರ',
  'nav.profile': 'ನನ್ನ ಪ್ರೊಫೈಲ್',
  'nav.notifications': 'ಅಧಿಸೂಚನೆಗಳು',
  'nav.settings': 'ಸೆಟ್ಟಿಂಗ್‌ಗಳು',
  'nav.help': 'ಸಹಾಯ ಮತ್ತು ಬೆಂಬಲ',
  'nav.logout': 'ಲಾಗ್ ಔಟ್',
  'nav.loggingOut': 'ಲಾಗ್ ಔಟ್ ಆಗುತ್ತಿದೆ…',
  'nav.backToHome': 'ಮುಖಪುಟಕ್ಕೆ ಹಿಂತಿರುಗಿ',
  'nav.backToSettings': 'ಸೆಟ್ಟಿಂಗ್‌ಗಳಿಗೆ ಹಿಂತಿರುಗಿ',
  'nav.openMenu': 'ನ್ಯಾವಿಗೇಷನ್ ಮೆನು ತೆರೆಯಿರಿ',
  'nav.closeMenu': 'ನ್ಯಾವಿಗೇಷನ್ ಮೆನು ಮುಚ್ಚಿರಿ',

  'greeting.morning': 'ಶುಭೋದಯ',
  'greeting.afternoon': 'ಶುಭ ಮಧ್ಯಾಹ್ನ',
  'greeting.evening': 'ಶುಭ ಸಂಜೆ',
  'home.subtitle': 'ಇಂದು ನೀವು ಏನು ಮಾಡಲು ಬಯಸುತ್ತೀರಿ?',
  'home.helpTooltip': 'ಧ್ವನಿ ಪಾವತಿಗಳ ಬಗ್ಗೆ ಸಹಾಯ ಬೇಕೇ?',

  'wallet.title': 'VoicePay ವಾಲೆಟ್',
  'wallet.availableBalance': 'ಲಭ್ಯವಿರುವ ಬ್ಯಾಲೆನ್ಸ್ (INR)',
  'wallet.hideBalance': 'ಬ್ಯಾಲೆನ್ಸ್ ಮರೆಮಾಡಿ',
  'wallet.showBalance': 'ಬ್ಯಾಲೆನ್ಸ್ ತೋರಿಸಿ',
  'wallet.addMoney': 'ಹಣ ಸೇರಿಸಿ',
  'wallet.sendMoney': 'ಹಣ ಕಳುಹಿಸಿ',
  'wallet.receiveMoney': 'ಹಣ ಸ್ವೀಕರಿಸಿ',
  'wallet.qrPayment': 'QR ಪಾವತಿ',
  'transactions.title': 'ವಹಿವಾಟು ಇತಿಹಾಸ',
  'transactions.searchPlaceholder': 'ಹೆಸರು, ವಹಿವಾಟು ID, ಉಲ್ಲೇಖ ಅಥವಾ ಟಿಪ್ಪಣಿಯಿಂದ ಹುಡುಕಿ…',
  'transactions.sensitiveHidden': 'ಗೌಪ್ಯತೆ ಸೆಟ್ಟಿಂಗ್‌ಗಳಿಂದ ಸೂಕ್ಷ್ಮ ವಿವರಗಳನ್ನು ಮರೆಮಾಡಲಾಗಿದೆ',

  'settings.title': 'ಸೆಟ್ಟಿಂಗ್‌ಗಳು',
  'settings.subtitle': 'ಭಾಷೆ, ಥೀಮ್, ಅಧಿಸೂಚನೆ, ಭದ್ರತೆ, ಸಾಧನಗಳು ಮತ್ತು ಸಹಾಯವನ್ನು ನಿರ್ವಹಿಸಿ.',
  'settings.demoBadge': 'ಹಂತ 8 · ಸ್ಥಳೀಯ ಆದ್ಯತೆಗಳು ಮತ್ತು ಡೆಮೊ ನಿಯಂತ್ರಣಗಳು',
  'settings.section.account': 'ಖಾತೆ ಆದ್ಯತೆಗಳು',
  'settings.section.accountDesc': 'ಭಾಷೆಯ ಆಯ್ಕೆಗಳು ಮತ್ತು ಮುಖ್ಯ ಖಾತೆ ಶಾರ್ಟ್‌ಕಟ್‌ಗಳು',
  'settings.section.appearance': 'ನೋಟ (ಥೀಮ್)',
  'settings.section.appearanceDesc': 'ಲೈಟ್ ಮೋಡ್, ಡಾರ್ಕ್ ಮೋಡ್ ಅಥವಾ ಸಿಸ್ಟಮ್ ಡೀಫಾಲ್ಟ್',
  'settings.section.notifications': 'ಅಧಿಸೂಚನೆಗಳು',
  'settings.section.notificationsDesc': 'ಪಾವತಿ, ಸಿಂಕ್ ಮತ್ತು ಭದ್ರತಾ ಎಚ್ಚರಿಕೆಗಳನ್ನು ನಿಯಂತ್ರಿಸಿ',
  'settings.section.privacy': 'ಗೌಪ್ಯತೆ ಮತ್ತು ಭದ್ರತೆ',
  'settings.section.privacyDesc': 'ಸೆಷನ್ ಲಾಕ್, ಟೈಮ್‌ಔಟ್, ಬ್ಯಾಲೆನ್ಸ್ ಗೋಚರತೆ ಮತ್ತು ಚಟುವಟಿಕೆ',
  'settings.section.authentication': 'ದೃಢೀಕರಣ',
  'settings.section.authenticationDesc': 'ಪಾಸ್‌ಕೀ, ಖಾಸಗಿ ಎಮೋಜಿ ಕ್ರಮ ಮತ್ತು ₹2,000+ ರಕ್ಷಣೆ',
  'settings.section.devices': 'ಸಾಧನ ನಿರ್ವಹಣೆ',
  'settings.section.devicesDesc': 'ನೋಂದಾಯಿತ ಡೆಮೊ ಸಾಧನಗಳನ್ನು (ಗರಿಷ್ಠ 2) ವೀಕ್ಷಿಸಿ ಮತ್ತು ರದ್ದುಗೊಳಿಸಿ',
  'settings.section.offline': 'ಆಫ್‌ಲೈನ್ ಪಾವತಿ ಆದ್ಯತೆಗಳು',
  'settings.section.offlineDesc': 'ಸಿಂಕ್ ನಿಯಂತ್ರಣಗಳು, ಬಾಕಿ ಆಫ್‌ಲೈನ್ ವಹಿವಾಟುಗಳು ಮತ್ತು ಮೀಸಲು ಬ್ಯಾಲೆನ್ಸ್',
  'settings.section.help': 'ಸಹಾಯ ಮತ್ತು ಬೆಂಬಲ',
  'settings.section.helpDesc': 'FAQ ಗಳು, ಮಾರ್ಗದರ್ಶಿಗಳು, ಡೆಮೊ ಬೆಂಬಲ ಚಾಟ್ ಮತ್ತು ಸಮಸ್ಯೆ ವರದಿ',
  'settings.section.about': 'VoicePay ಬಗ್ಗೆ',
  'settings.section.aboutDesc': 'ಆವೃತ್ತಿ, ಉತ್ಪನ್ನ ವಿವರಣೆ, ಗೌಪ್ಯತೆ ಮತ್ತು ನಿಯಮಗಳು',
  'settings.section.logout': 'ಲಾಗ್ ಔಟ್',
  'settings.section.logoutDesc': 'ನಿಮ್ಮ ಖಾತೆಯ ಡೇಟಾವನ್ನು ಸುರಕ್ಷಿತವಾಗಿರಿಸಿ ಪ್ರಸ್ತುತ ಸೆಷನ್ ಕೊನೆಗೊಳಿಸಿ',

  'account.languageTitle': 'ಇಂಟರ್ಫೇಸ್ ಭಾಷೆ',
  'account.languageDesc': 'ಬೆಂಬಲಿತ ಲೇಬಲ್‌ಗಳು, ಮೆನುಗಳು, ಬಟನ್‌ಗಳು ಮತ್ತು ಸೆಟ್ಟಿಂಗ್‌ಗಳನ್ನು ನವೀಕರಿಸುತ್ತದೆ. ಬಳಕೆದಾರರ ಹೆಸರುಗಳು, ವಹಿವಾಟು ID ಗಳು ಮತ್ತು ವಾಲೆಟ್ ID ಗಳು ಬದಲಾಗುವುದಿಲ್ಲ.',
  'account.savedNotice': 'ಭಾಷೆಯ ಆದ್ಯತೆಯನ್ನು ಉಳಿಸಲಾಗಿದೆ.',
  'appearance.title': 'ಥೀಮ್ ಮೋಡ್',
  'appearance.light': 'ಲೈಟ್ ಮೋಡ್',
  'appearance.lightDesc': 'ಸ್ಪಷ್ಟ ನೇವಿ ಕಾರ್ಡ್‌ಗಳು ಮತ್ತು ಆಂಬರ್ ಬಟನ್‌ಗಳೊಂದಿಗೆ ತಿಳಿ ಲಿನಿನ್ ಹಿನ್ನೆಲೆ',
  'appearance.dark': 'ಡಾರ್ಕ್ ಮೋಡ್',
  'appearance.darkDesc': 'ಓದಲು ಸುಲಭವಾದ ಲಿನಿನ್ ಪಠ್ಯದೊಂದಿಗೆ ಆಳವಾದ ನೇವಿ ಇಂಟರ್ಫೇಸ್',
  'appearance.system': 'ಸಿಸ್ಟಮ್ ಡೀಫಾಲ್ಟ್',
  'appearance.systemDesc': 'ನಿಮ್ಮ ಸಾಧನ ಅಥವಾ ಬ್ರೌಸರ್‌ನ ಥೀಮ್ ಅನ್ನು ಸ್ವಯಂಚಾಲಿತವಾಗಿ ಅನುಸರಿಸುತ್ತದೆ',

  'logout.dialogTitle': 'VoicePay ನಿಂದ ಲಾಗ್ ಔಟ್ ಮಾಡಬೇಕೇ?',
  'logout.dialogBody': 'ಪ್ರಸ್ತುತ ಸೆಷನ್ ಅನ್ನು ಕೊನೆಗೊಳಿಸುವುದರಿಂದ ನೀವು ಸ್ವಾಗತ ಪರದೆಗೆ ಹಿಂತಿರುಗುತ್ತೀರಿ. ನಿಮ್ಮ ವಾಲೆಟ್ ದಾಖಲೆಗಳು, ವಹಿವಾಟು ಇತಿಹಾಸ, ಪ್ರೊಫೈಲ್ ಮತ್ತು ಆದ್ಯತೆಗಳು ಸುರಕ್ಷಿತವಾಗಿರುತ್ತವೆ.',
  'logout.cancel': 'ರದ್ದುಮಾಡಿ',
  'logout.confirm': 'ಲಾಗ್ ಔಟ್ ದೃಢೀಕರಿಸಿ',

  'common.enabled': 'ಸಕ್ರಿಯ',
  'common.disabled': 'ನಿಷ್ಕ್ರಿಯ',
  'common.save': 'ಉಳಿಸಿ',
  'common.cancel': 'ರದ್ದುಮಾಡಿ',
  'common.confirm': 'ದೃಢೀಕರಿಸಿ',
  'common.help': 'ಸಹಾಯ',
};

const DICTIONARIES: Record<AppLanguage, Partial<Record<TranslationKey, string>>> = {
  en: EN_STRINGS,
  hi: HI_STRINGS,
  kn: KN_STRINGS,
};

/**
 * Translates an interface key into the selected language with guaranteed English fallback.
 * Never used on user names, transaction IDs, wallet IDs, or user-generated content.
 */
export function translateText(language: AppLanguage, key: TranslationKey): string {
  return DICTIONARIES[language]?.[key] ?? EN_STRINGS[key] ?? key;
}

export function getLocalizedGreeting(
  language: AppLanguage,
  date: Date = new Date(),
): string {
  const hour = date.getHours();
  if (hour < 12) return translateText(language, 'greeting.morning');
  if (hour < 17) return translateText(language, 'greeting.afternoon');
  return translateText(language, 'greeting.evening');
}
