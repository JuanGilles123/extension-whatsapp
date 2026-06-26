import { PlatformAdapter } from './adapter';
import { WhatsAppAdapter } from './whatsapp';
import { TelegramAdapter } from './telegram';
import { GenericAdapter } from './generic';

export function getActiveAdapter(): PlatformAdapter {
  const adapters: PlatformAdapter[] = [
    new WhatsAppAdapter(),
    new TelegramAdapter()
  ];

  for (const adapter of adapters) {
    if (adapter.detectPlatform()) {
      return adapter;
    }
  }

  // Fallback generic adapter
  return new GenericAdapter();
}
