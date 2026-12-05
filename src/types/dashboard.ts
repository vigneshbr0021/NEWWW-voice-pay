import { AuthenticatedRoute } from './auth';

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
}

export interface ChatMessage {
  id: string;
  sender: 'assistant' | 'user';
  text: string;
  timestamp: string;
}

export interface PlaceholderFeatureMeta {
  route: Exclude<AuthenticatedRoute, 'home' | 'profile'>;
  title: string;
  subtitle: string;
  description: string;
  stageNotice: string;
}
