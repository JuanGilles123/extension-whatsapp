import { ExtractedImage } from '../types';
import { PlatformAdapter } from './adapter';

export class TelegramAdapter implements PlatformAdapter {
  platformId = 'telegram';
  private observer: MutationObserver | null = null;
  private onSelectionChangeCallback: ((selectedIds: string[]) => void) | null = null;
  private selectedIds: Set<string> = new Set();
  private extractedCache: Map<string, ExtractedImage> = new Map();

  detectPlatform(): boolean {
    return window.location.href.includes('web.telegram.org');
  }

  injectCheckboxes(onSelectionChange: (selectedIds: string[]) => void): void {
    this.onSelectionChangeCallback = onSelectionChange;
    this.selectedIds.clear();
    this.extractedCache.clear();

    this.processExistingMessages();

    // Observe body for dynamic messages
    this.observer = new MutationObserver((mutations) => {
      let shouldProcess = false;
      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) {
          shouldProcess = true;
          break;
        }
      }
      if (shouldProcess) {
        this.processExistingMessages();
      }
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    console.log('[PrintFlow] Telegram checkboxes injected.');
  }

  removeCheckboxes(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    const containers = document.querySelectorAll('.printflow-checkbox-container');
    containers.forEach((container) => container.remove());

    const messages = document.querySelectorAll('.printflow-selectable-message');
    messages.forEach((msg) => {
      msg.classList.remove('printflow-selectable-message');
      msg.classList.remove('printflow-message-selected');
      msg.removeAttribute('data-printflow-injected');
    });

    this.selectedIds.clear();
    this.extractedCache.clear();
    this.onSelectionChangeCallback = null;
    console.log('[PrintFlow] Telegram checkboxes removed.');
  }

  private processExistingMessages(): void {
    // Selectors for Telegram Web (both Version A and K)
    const msgSelectors = [
      '.Message',
      '.message-list-item',
      '.message',
      '.message-bubble',
      '[data-mid]',
      '[data-msg-id]'
    ].join(',');

    const messages = document.querySelectorAll(msgSelectors);

    messages.forEach((msg, idx) => {
      try {
        if (msg.getAttribute('data-printflow-injected') === 'true') {
          return;
        }

        const img = msg.querySelector('img');
        if (!img) {
          return;
        }

        const src = img.getAttribute('src') || '';
        if (!src) {
          return;
        }

        // Filter out small icons/emojis and stickers
        const isSticker = msg.querySelector('.sticker') || msg.querySelector('[class*="sticker"]') || msg.querySelector('[class*="emoji"]');
        if (isSticker) {
          return;
        }

        // Establish message ID
        const msgId = msg.getAttribute('data-mid') || 
                      msg.getAttribute('data-msg-id') || 
                      msg.getAttribute('id') || 
                      `tg-msg-${idx}-${Math.random().toString(36).substring(2, 7)}`;

        msg.setAttribute('data-printflow-injected', 'true');
        msg.classList.add('printflow-selectable-message');
        (msg as HTMLElement).style.position = 'relative';

        const container = document.createElement('div');
        container.className = 'printflow-checkbox-container';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'printflow-checkbox';
        checkbox.checked = this.selectedIds.has(msgId);
        checkbox.dataset.messageId = msgId;

        checkbox.addEventListener('change', async (e) => {
          const target = e.target as HTMLInputElement;
          if (target.checked) {
            this.selectedIds.add(msgId);
            msg.classList.add('printflow-message-selected');
            
            // Auto-cache on check using canvas/fetch dual extraction
            try {
              container.style.opacity = '0.5';
              const extImg = await this.extractSingleImage(msgId, msg, img);
              if (extImg) {
                this.extractedCache.set(msgId, extImg);
              }
            } catch (err) {
              console.error('[PrintFlow] Telegram caching failed:', err);
            } finally {
              container.style.opacity = '1';
            }
          } else {
            this.selectedIds.delete(msgId);
            this.extractedCache.delete(msgId);
            msg.classList.remove('printflow-message-selected');
          }

          if (this.onSelectionChangeCallback) {
            this.onSelectionChangeCallback(Array.from(this.selectedIds));
          }
        });

        container.appendChild(checkbox);

        msg.appendChild(container);
      } catch (err) {
        console.error('[PrintFlow] Error processing Telegram bubble:', err);
      }
    });
  }

  private async extractSingleImage(id: string, msg: Element, img: HTMLImageElement): Promise<ExtractedImage | null> {
    const src = img.getAttribute('src');
    if (!src) return null;

    const width = img.naturalWidth || img.width || 0;
    const height = img.naturalHeight || img.height || 0;

    if (width < 32 || height < 32) {
      console.warn(`[PrintFlow] Skipping image because it is too small (${width}x${height}):`, id);
      return null;
    }

    const base64Data = await this.imgToBase64(img);
    if (!base64Data) {
      console.error('[PrintFlow] Failed to convert Telegram image to Data URL:', id);
      return null;
    }

    // Search metadata
    let sender = 'Telegram';
    const senderEl = msg.querySelector('.title, .sender, [class*="sender"], [class*="name"]');
    if (senderEl) {
      sender = senderEl.textContent?.trim() || 'Telegram';
    }

    let timestamp = Date.now();
    const timeEl = msg.querySelector('.time, [class*="time"], [class*="date"]');
    if (timeEl) {
      const rawTime = timeEl.getAttribute('title') || timeEl.textContent || '';
      timestamp = Date.parse(rawTime) || Date.now();
    }

    const name = `telegram_${id.replace(/[^\w-]/g, '')}_${Math.floor(Math.random()*1000)}.jpg`;

    return {
      id,
      src: base64Data,
      width,
      height,
      name,
      timestamp,
      sender,
      platform: 'telegram',
    };
  }

  private async imgToBase64(img: HTMLImageElement): Promise<string> {
    const src = img.getAttribute('src') || '';
    if (!src) return '';

    // Tier 1: Canvas extraction
    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width || 300;
      canvas.height = img.naturalHeight || img.height || 300;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
        if (dataUrl && dataUrl.startsWith('data:image/')) {
          return dataUrl;
        }
      }
    } catch (canvasErr) {
      console.warn('[PrintFlow] Canvas export failed in Telegram, trying fetch fallback:', canvasErr);
    }

    // Tier 2: Fetch fallback
    try {
      const response = await fetch(src);
      const blob = await response.blob();
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch (fetchErr) {
      console.error('[PrintFlow] Fetch fallback in Telegram also failed:', fetchErr);
    }

    return '';
  }

  async extractImages(selectedIds: string[]): Promise<ExtractedImage[]> {
    const images: ExtractedImage[] = [];

    for (let i = 0; i < selectedIds.length; i++) {
      const id = selectedIds[i];

      if (this.extractedCache.has(id)) {
        const cached = this.extractedCache.get(id);
        if (cached) {
          images.push(cached);
          continue;
        }
      }

      // Fallback
      let msg = document.querySelector(`[data-mid="${id}"]`) || 
                document.querySelector(`[data-msg-id="${id}"]`) || 
                document.getElementById(id);

      if (!msg) {
        const selectables = document.querySelectorAll('.printflow-selectable-message');
        for (const item of selectables) {
          const cb = item.querySelector('.printflow-checkbox') as HTMLInputElement;
          if (cb && cb.dataset.messageId === id) {
            msg = item;
            break;
          }
        }
      }

      if (!msg) continue;

      const img = msg.querySelector('img');
      if (!img) continue;

      try {
        const extracted = await this.extractSingleImage(id, msg, img);
        if (extracted) {
          images.push(extracted);
        }
      } catch (err) {
        console.error(`[PrintFlow] Fallback Telegram extraction error for message ${id}:`, err);
      }
    }

    return images;
  }
}
