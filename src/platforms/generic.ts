import { ExtractedImage } from '../types';
import { PlatformAdapter } from './adapter';

export class GenericAdapter implements PlatformAdapter {
  platformId = 'generic';
  private observer: MutationObserver | null = null;
  private onSelectionChangeCallback: ((selectedIds: string[]) => void) | null = null;
  private selectedIds: Set<string> = new Set();
  private extractedCache: Map<string, ExtractedImage> = new Map();

  detectPlatform(): boolean {
    return true;
  }

  injectCheckboxes(onSelectionChange: (selectedIds: string[]) => void): void {
    this.onSelectionChangeCallback = onSelectionChange;
    this.selectedIds.clear();
    this.extractedCache.clear();

    this.processExistingMessages();

    this.observer = new MutationObserver(() => {
      this.processExistingMessages();
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    console.log('[PrintFlow] Generic checkboxes injected.');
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
  }

  private processExistingMessages(): void {
    const images = document.querySelectorAll('img');

    images.forEach((img, idx) => {
      try {
        if (img.getAttribute('data-printflow-injected') === 'true') {
          return;
        }

        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        if (width > 0 && height > 0 && (width < 80 || height < 80)) {
          return;
        }

        const src = img.getAttribute('src') || '';
        if (!src || src.startsWith('data:image/svg+xml') || src.includes('emoji')) {
          return;
        }

        const msgId = `gen-img-${idx}-${Math.random().toString(36).substring(2, 7)}`;

        img.setAttribute('data-printflow-injected', 'true');
        
        // Wrap parent relative
        const parent = img.parentElement;
        if (!parent) return;
        parent.style.position = 'relative';
        parent.classList.add('printflow-selectable-message');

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
            parent.classList.add('printflow-message-selected');
            
            // Auto-cache using canvas/fetch dual extraction
            try {
              container.style.opacity = '0.5';
              const extImg = await this.extractSingleImage(msgId, img);
              if (extImg) {
                this.extractedCache.set(msgId, extImg);
              }
            } catch (err) {
              console.error('[PrintFlow] Generic caching error:', err);
            } finally {
              container.style.opacity = '1';
            }
          } else {
            this.selectedIds.delete(msgId);
            this.extractedCache.delete(msgId);
            parent.classList.remove('printflow-message-selected');
          }

          if (this.onSelectionChangeCallback) {
            this.onSelectionChangeCallback(Array.from(this.selectedIds));
          }
        });

        container.appendChild(checkbox);
        parent.appendChild(container);
      } catch (err) {
        console.error('[PrintFlow] Generic injection error:', err);
      }
    });
  }

  private async extractSingleImage(id: string, img: HTMLImageElement): Promise<ExtractedImage | null> {
    const width = img.naturalWidth || img.width || 0;
    const height = img.naturalHeight || img.height || 0;

    const base64Data = await this.imgToBase64(img);
    if (!base64Data) return null;

    const name = `image_${id.substring(8)}_${Math.floor(Math.random()*1000)}.jpg`;

    return {
      id,
      src: base64Data,
      width,
      height,
      name,
      timestamp: Date.now(),
      sender: 'Web Image',
      platform: 'generic',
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
      console.warn('[PrintFlow] Canvas export failed in Generic, trying fetch fallback:', canvasErr);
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
      console.error('[PrintFlow] Fetch fallback in Generic also failed:', fetchErr);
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
      const checkboxes = document.querySelectorAll('.printflow-checkbox');
      let targetImg: HTMLImageElement | null = null;

      for (const cb of checkboxes) {
        const input = cb as HTMLInputElement;
        if (input.dataset.messageId === id) {
          const parent = input.parentElement?.parentElement;
          if (parent) {
            targetImg = parent.querySelector('img');
          }
          break;
        }
      }

      if (!targetImg) continue;

      try {
        const extracted = await this.extractSingleImage(id, targetImg);
        if (extracted) {
          images.push(extracted);
        }
      } catch (err) {
        console.error('[PrintFlow] Fallback generic extract error:', err);
      }
    }

    return images;
  }
}
