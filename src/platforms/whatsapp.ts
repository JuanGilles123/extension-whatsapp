import { ExtractedImage } from '../types';
import { PlatformAdapter } from './adapter';
import { logToUI } from '../utils/logger';

export class WhatsAppAdapter implements PlatformAdapter {
  platformId = 'whatsapp';
  private observer: MutationObserver | null = null;
  private onSelectionChangeCallback: ((selectedIds: string[]) => void) | null = null;
  private selectedIds: Set<string> = new Set();
  
  // Cache extracted images immediately when selected to avoid virtualization/scrolling loss
  private extractedCache: Map<string, ExtractedImage> = new Map();

  detectPlatform(): boolean {
    return window.location.href.includes('web.whatsapp.com');
  }

  injectCheckboxes(onSelectionChange: (selectedIds: string[]) => void): void {
    this.onSelectionChangeCallback = onSelectionChange;
    this.selectedIds.clear();
    this.extractedCache.clear();

    logToUI('info', 'Activating selection mode: processing existing messages...');

    // 1. Inject checkboxes in existing messages
    this.processExistingMessages();

    // 2. Observe changes in DOM for dynamic messages
    const chatContainer = document.body;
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

    this.observer.observe(chatContainer, {
      childList: true,
      subtree: true,
    });

    logToUI('info', 'WhatsApp observer successfully attached to chat DOM.');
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

    // Also remove classes from inner wrappers
    const wrappers = document.querySelectorAll('.printflow-message-selected');
    wrappers.forEach((wrap) => {
      wrap.classList.remove('printflow-message-selected');
      wrap.classList.remove('printflow-selectable-message');
    });

    this.selectedIds.clear();
    this.extractedCache.clear();
    this.onSelectionChangeCallback = null;
    logToUI('info', 'WhatsApp checkboxes and observer removed.');
  }

  private processExistingMessages(): void {
    // 1. Process regular message bubbles in active chat window
    this.processChatMessages();

    // 2. Process the media viewer overlay (if currently open)
    this.processMediaViewer();
  }

  private processChatMessages(): void {
    // Find all message containers. WhatsApp Web uses div[data-id] for message bubbles.
    const messages = document.querySelectorAll('div[data-id]');

    messages.forEach((msg) => {
      try {
        const msgId = msg.getAttribute('data-id');
        if (!msgId) return;

        // Find all image tags inside this message bubble
        const imgs = msg.querySelectorAll('img');
        if (imgs.length === 0) {
          return;
        }

        // Filter out stickers and small avatars
        const isSticker = msg.querySelector('div[class*="sticker"]') || msg.querySelector('div[data-pre-plain-text*="Sticker"]');
        if (isSticker) {
          return;
        }

        // Find valid image elements (dimensions >= 40px, excluding emojis)
        const validImgs: HTMLImageElement[] = [];
        imgs.forEach((im) => {
          const w = im.naturalWidth || im.width || 0;
          const h = im.naturalHeight || im.height || 0;
          
          // Filter out emojis
          const isEmoji = im.classList.contains('wa-emoji') || 
                          (im.className && typeof im.className === 'string' && im.className.includes('emoji')) ||
                          (im.getAttribute('src') || '').includes('emoji');

          // We filter out images where either dimension is too small (emojis are ~20px)
          if (w >= 40 && h >= 40 && !isEmoji) {
            validImgs.push(im as HTMLImageElement);
          }
        });

        if (validImgs.length === 0) {
          return;
        }

        // Mark the outer message bubble
        msg.classList.add('printflow-selectable-message');

        // If there are multiple images (a group), we only keep the first one to avoid clutter and handle cases with 4+ images
        const imgsToProcess = validImgs.length > 1 ? [validImgs[0]] : validImgs;

        // Loop through valid images inside this message bubble to overlay checkboxes
        imgsToProcess.forEach((validImg, idx) => {
          try {
            if (validImg.getAttribute('data-printflow-injected') === 'true') {
              return;
            }
            validImg.setAttribute('data-printflow-injected', 'true');

            // Unique ID for each image inside the group
            const isGroup = validImgs.length > 1;
            const imageSelectionId = isGroup ? `${msgId}_pf_all` : `${msgId}_pf_0`;
            
            // Place the checkbox in the closest relative wrapper div of this image in the grid
            const wrapper = (validImg.parentElement || msg) as HTMLElement;
            wrapper.style.position = 'relative';
            wrapper.classList.add('printflow-selectable-message');

            const container = document.createElement('div');
            container.className = 'printflow-checkbox-container';
            // Mark grouped layouts for styled checkbox overlay adjustments
            if (isGroup) {
              container.classList.add('grouped');
            }

            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'printflow-checkbox';
            checkbox.checked = this.selectedIds.has(imageSelectionId);
            checkbox.dataset.messageId = imageSelectionId;

            // Async pre-caching when checked to bypass DOM virtualization and handle fetch fallbacks
            checkbox.addEventListener('change', async (e) => {
              const target = e.target as HTMLInputElement;
              if (target.checked) {
                this.selectedIds.add(imageSelectionId);
                if (isGroup) {
                  msg.querySelectorAll('.printflow-selectable-message').forEach(el => el.classList.add('printflow-message-selected'));
                } else {
                  wrapper.classList.add('printflow-message-selected');
                }
                logToUI('info', `Checkbox checked: isGroup=${isGroup} inside bubble=${msgId.substring(0, 10)}...`);
                
                try {
                  container.style.opacity = '0.5'; // Visual loading feedback
                  if (isGroup) {
                    let successCount = 0;
                    for (let gIdx = 0; gIdx < validImgs.length; gIdx++) {
                      const subId = `${msgId}_pf_${gIdx}`;
                      const extImg = await this.extractSingleImage(subId, msg, validImgs[gIdx]);
                      if (extImg) {
                        this.extractedCache.set(subId, extImg);
                        successCount++;
                      }
                    }
                    logToUI('info', `Cached ${successCount} of ${validImgs.length} grouped images successfully.`);
                  } else {
                    const extImg = await this.extractSingleImage(imageSelectionId, msg, validImg);
                    if (extImg) {
                      this.extractedCache.set(imageSelectionId, extImg);
                      logToUI('info', `Cached image successfully: ${extImg.width}x${extImg.height}px (${Math.round(extImg.src.length / 1024)} KB)`);
                    } else {
                      logToUI('warn', `Failed to extract image content: ${imageSelectionId}`);
                    }
                  }
                } catch (err: any) {
                  logToUI('error', `Caching failed for selection ${imageSelectionId}`, err);
                } finally {
                  container.style.opacity = '1';
                }
              } else {
                this.selectedIds.delete(imageSelectionId);
                if (isGroup) {
                  msg.querySelectorAll('.printflow-selectable-message').forEach(el => el.classList.remove('printflow-message-selected'));
                  for (let gIdx = 0; gIdx < validImgs.length; gIdx++) {
                    this.extractedCache.delete(`${msgId}_pf_${gIdx}`);
                  }
                } else {
                  this.extractedCache.delete(imageSelectionId);
                  wrapper.classList.remove('printflow-message-selected');
                }
                logToUI('info', `Checkbox unchecked: isGroup=${isGroup} inside bubble=${msgId.substring(0, 10)}...`);
              }

              if (this.onSelectionChangeCallback) {
                this.onSelectionChangeCallback(Array.from(this.selectedIds));
              }
            });

            container.appendChild(checkbox);
            wrapper.appendChild(container);
          } catch (err) {
            logToUI('error', `Error injecting checkbox for image index ${idx} inside bubble ${msgId}`, err);
          }
        });

      } catch (err: any) {
        logToUI('error', 'Error in processExistingMessages message loop', err);
      }
    });
  }

  // Extract metadata and compile single image data using dual-tier Canvas + Fetch fallback
  private async extractSingleImage(id: string, msg: Element, img: HTMLImageElement): Promise<ExtractedImage | null> {
    const src = img.getAttribute('src');
    if (!src) {
      logToUI('warn', `extractSingleImage: img element has no src attribute for message ${id}`);
      return null;
    }

    // Get actual dimensions
    const width = img.naturalWidth || img.width || 0;
    const height = img.naturalHeight || img.height || 0;

    // Convert image to base64 using dual-tier extractor
    const base64Data = await this.imgToBase64(img);
    if (!base64Data) {
      logToUI('error', `Failed to extract base64 from image: width=${width}, height=${height}, src=${src.substring(0, 50)}...`);
      return null;
    }

    // Extract metadata
    const timeEl = msg.querySelector('div[class*="copyable-text"]');
    let timestamp = Date.now();
    if (timeEl) {
      const rawText = timeEl.getAttribute('data-pre-plain-text') || ''; // e.g., "[11:23 AM, 6/25/2026] Name: "
      const dateMatch = rawText.match(/\[([^\]]+)\]/);
      if (dateMatch && dateMatch[1]) {
        timestamp = Date.parse(dateMatch[1]) || Date.now();
      }
    }

    const textWrapper = msg.querySelector('div[data-pre-plain-text]');
    let sender = 'WhatsApp';
    if (textWrapper) {
      const rawText = textWrapper.getAttribute('data-pre-plain-text') || '';
      const nameMatch = rawText.match(/\]\s*([^:]+):/);
      if (nameMatch && nameMatch[1]) {
        sender = nameMatch[1].trim();
      }
    }

    const cleanId = id.replace(/[^\w-]/g, '');
    const name = `whatsapp_${cleanId.substring(Math.max(0, cleanId.length - 20))}_${Math.floor(Math.random()*1000)}.jpg`;

    return {
      id,
      src: base64Data,
      width,
      height,
      name,
      timestamp,
      sender,
      platform: 'whatsapp',
    };
  }

  // Dual-Tier base64 extractor: Try Canvas first (CSP safe), fallback to Fetch (CORS safe due to extension host permissions)
  private async imgToBase64(el: HTMLElement): Promise<string> {
    let src = '';
    if (el.tagName.toLowerCase() === 'img') {
      src = el.getAttribute('src') || '';
    } else {
      const bg = el.style.backgroundImage || '';
      const match = bg.match(/url\("?([^"\)]+)"?\)/);
      if (match) {
        src = match[1];
      }
    }
    if (!src) return '';

    if (src.startsWith('data:image/')) {
      return src;
    }

    // Tier 1: Canvas drawing (Safe for blobs and same-origin)
    try {
      const tempImg = new Image();
      tempImg.crossOrigin = 'anonymous';
      
      const loadPromise = new Promise<string>((resolve, reject) => {
        tempImg.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = tempImg.naturalWidth || 300;
            canvas.height = tempImg.naturalHeight || 300;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(tempImg, 0, 0, canvas.width, canvas.height);
              const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
              resolve(dataUrl);
            } else {
              reject(new Error('Canvas context not available'));
            }
          } catch (canvasErr) {
            reject(canvasErr);
          }
        };
        tempImg.onerror = (err) => reject(err);
      });

      tempImg.src = src;
      const dataUrl = await loadPromise;
      if (dataUrl && dataUrl.startsWith('data:image/')) {
        return dataUrl;
      }
    } catch (canvasErr: any) {
      logToUI('warn', `Canvas drawing failed for URL. Falling back to fetch. Source = ${src.substring(0, 50)}...`, canvasErr);
    }

    // Tier 2: Fetch fallback (Safe for cross-origin URLs since extensions bypass CORS via host_permissions)
    try {
      const response = await fetch(src);
      const blob = await response.blob();
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          if (typeof reader.result === 'string') {
            resolve(reader.result);
          } else {
            reject(new Error('FileReader result is not a string'));
          }
        };
        reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
        reader.readAsDataURL(blob);
      });
    } catch (fetchErr: any) {
      logToUI('error', `Fetch fallback also failed for URL: ${src.substring(0, 70)}...`, fetchErr);
    }

    return '';
  }

  async extractImages(selectedIds: string[]): Promise<ExtractedImage[]> {
    const images: ExtractedImage[] = [];
    logToUI('info', `extractImages called for ${selectedIds.length} items`);

    for (let i = 0; i < selectedIds.length; i++) {
      const id = selectedIds[i];

      // Handle grouped/album selection ID
      if (id.endsWith('_pf_all')) {
        const msgId = id.substring(0, id.length - 7);
        let foundAny = false;
        
        // Try retrieving all sub-images from the cache first
        for (const [cacheId, cachedImg] of this.extractedCache.entries()) {
          if (cacheId.startsWith(msgId + '_pf_') && cacheId !== id) {
            images.push(cachedImg);
            foundAny = true;
          }
        }
        
        // Fallback: extract on-the-fly from DOM
        if (!foundAny) {
          logToUI('warn', `Grouped images not found in cache, performing fallback DOM lookup for bubble: ${msgId}`);
          const msg = document.querySelector(`div[data-id="${msgId}"]`);
          if (msg) {
            const imgs = msg.querySelectorAll('img');
            const validImgs: HTMLImageElement[] = [];
            imgs.forEach((im) => {
              const w = im.naturalWidth || im.width || 0;
              const h = im.naturalHeight || im.height || 0;
              const isEmoji = im.classList.contains('wa-emoji') || 
                              (im.className && typeof im.className === 'string' && im.className.includes('emoji')) ||
                              (im.getAttribute('src') || '').includes('emoji');
              if (w >= 40 && h >= 40 && !isEmoji) {
                validImgs.push(im as HTMLImageElement);
              }
            });
            for (let idx = 0; idx < validImgs.length; idx++) {
              const subId = `${msgId}_pf_${idx}`;
              try {
                const extracted = await this.extractSingleImage(subId, msg, validImgs[idx]);
                if (extracted) {
                  images.push(extracted);
                }
              } catch (err) {
                logToUI('error', `Fallback extraction failed for grouped image ${subId}`, err);
              }
            }
          }
        }
        continue;
      }

      // Check if image is already cached (normal single image selection)
      if (this.extractedCache.has(id)) {
        const cached = this.extractedCache.get(id);
        if (cached) {
          images.push(cached);
          continue;
        }
      }

      // Fallback: extract on-the-fly if not in cache (e.g. scrolling virtualization)
      logToUI('warn', `Image not found in cache during extraction, attempting DOM lookup: imgId=${id}`);
      
      const pfIndex = id.lastIndexOf('_pf_');
      if (pfIndex === -1) continue;

      const msgId = id.substring(0, pfIndex);
      const imgIdx = parseInt(id.substring(pfIndex + 4));

      const msg = document.querySelector(`div[data-id="${msgId}"]`);
      if (!msg) {
        logToUI('error', `Message bubble not found in DOM for id: ${msgId}`);
        continue;
      }

      // Re-evaluate best image element in DOM
      const imgs = msg.querySelectorAll('img');
      const validImgs: HTMLImageElement[] = [];
      imgs.forEach((im) => {
        const w = im.naturalWidth || im.width || 0;
        const h = im.naturalHeight || im.height || 0;
        const isEmoji = im.classList.contains('wa-emoji') || 
                        (im.className && typeof im.className === 'string' && im.className.includes('emoji')) ||
                        (im.getAttribute('src') || '').includes('emoji');
        if (w >= 40 && h >= 40 && !isEmoji) {
          validImgs.push(im as HTMLImageElement);
        }
      });

      const targetImg = validImgs[imgIdx];
      if (!targetImg) {
        logToUI('error', `Image element index ${imgIdx} not found in bubble ${msgId}`);
        continue;
      }

      try {
        const extracted = await this.extractSingleImage(id, msg, targetImg);
        if (extracted) {
          images.push(extracted);
        }
      } catch (err: any) {
        logToUI('error', `Fallback extraction failed for image ${id}`, err);
      }
    }

    return images;
  }

  // Find the media viewer container overlay using accessibility labels or specific DOM elements
  private findMediaViewer(): HTMLElement | null {
    // 1. Try to find via close button or controls
    const closeBtn = document.querySelector(
      '[aria-label="Cerrar"], [aria-label="Close"], [data-testid="media-viewer-close"], [data-testid*="close"], [data-testid*="x-viewer"]'
    );
    if (closeBtn) {
      const overlay = closeBtn.closest('div[style*="z-index"]') || 
                      closeBtn.closest('div[class*="viewer"]') || 
                      closeBtn.closest('[role="dialog"]') ||
                      closeBtn.parentElement?.parentElement?.parentElement;
      if (overlay) return overlay as HTMLElement;
    }

    // 2. Try to find the page count element text "1 de X" or "1 of X"
    const divs = document.querySelectorAll('div, span');
    for (let i = 0; i < divs.length; i++) {
      const text = divs[i].textContent?.trim() || '';
      if (/^\d+\s+(de|of)\s+\d+$/.test(text)) {
        const overlay = divs[i].closest('div[style*="z-index"]') || 
                        divs[i].closest('div[class*="viewer"]') || 
                        divs[i].closest('[role="dialog"]') ||
                        divs[i].parentElement?.parentElement?.parentElement;
        if (overlay) return overlay as HTMLElement;
      }
    }

    // 3. Fallback to typical viewer containers
    const fallbackViewer = document.querySelector('div[class*="viewer"], div[class*="Viewer"], [role="dialog"]');
    if (fallbackViewer) {
      return fallbackViewer as HTMLElement;
    }

    return null;
  }

  private getViewerThumbnails(viewer: HTMLElement): HTMLElement[] {
    const elements = viewer.querySelectorAll('img, div[style*="background-image"]');
    const thumbnails: HTMLElement[] = [];
    
    elements.forEach((el) => {
      const htmlEl = el as HTMLElement;
      const rect = htmlEl.getBoundingClientRect();
      const w = rect.width || 0;
      const h = rect.height || 0;
      
      let src = '';
      if (htmlEl.tagName.toLowerCase() === 'img') {
        src = htmlEl.getAttribute('src') || '';
      } else {
        const bg = htmlEl.style.backgroundImage || '';
        const match = bg.match(/url\("?([^"\)]+)"?\)/);
        if (match) {
          src = match[1];
        }
      }
      
      if (!src) return;
      
      const isEmoji = htmlEl.classList.contains('wa-emoji') || 
                      (htmlEl.className && typeof htmlEl.className === 'string' && htmlEl.className.includes('emoji')) ||
                      src.includes('emoji');
      
      // Log candidates to the diagnostic logs for traceability
      logToUI('info', `Viewer image candidate: tag=${htmlEl.tagName} w=${w} h=${h} top=${Math.round(rect.top)} innerH=${window.innerHeight}`);
      
      // Thumbnail criteria: located in the bottom 35% of screen, small size, not emoji
      if (
        rect.top > window.innerHeight * 0.65 &&
        w >= 20 && w <= 130 &&
        h >= 20 && h <= 130 &&
        !isEmoji
      ) {
        thumbnails.push(htmlEl);
      }
    });
    
    return thumbnails;
  }

  // Inject a Select All button floating above the media viewer bottom carousel
  private injectViewerSelectAllButton(viewer: HTMLElement, thumbnails: HTMLElement[]): void {
    if (document.querySelector('.printflow-viewer-select-all')) return;

    const btn = document.createElement('button');
    btn.className = 'printflow-viewer-select-all';
    btn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 2px;"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 12 2 2 4-4"/></svg>
      Seleccionar todas
    `;

    btn.addEventListener('click', () => {
      const checkboxes = viewer.querySelectorAll('.printflow-checkbox-container.grouped input[type="checkbox"]');
      let checkedCount = 0;
      checkboxes.forEach((cb) => {
        const input = cb as HTMLInputElement;
        if (!input.checked) {
          input.checked = true;
          input.dispatchEvent(new Event('change'));
          checkedCount++;
        }
      });
      logToUI('info', `Select All clicked in media viewer: selected ${checkedCount} images.`);
    });

    viewer.appendChild(btn);
  }

  // Process and inject checkboxes onto the bottom carousel thumbnails in the media viewer
  private processMediaViewer(): void {
    const viewer = this.findMediaViewer();
    if (!viewer) {
      const existingSelectAll = document.querySelector('.printflow-viewer-select-all');
      if (existingSelectAll) existingSelectAll.remove();
      return;
    }

    const thumbnails = this.getViewerThumbnails(viewer);
    logToUI('info', `processMediaViewer: Found ${thumbnails.length} matching thumbnails.`);
    if (thumbnails.length === 0) return;

    // Inject the Seleccionar Todas floating button
    this.injectViewerSelectAllButton(viewer, thumbnails);

    // Inject checkbox overlays
    thumbnails.forEach((thumb, idx) => {
      try {
        let src = '';
        if (thumb.tagName.toLowerCase() === 'img') {
          src = thumb.getAttribute('src') || '';
        } else {
          const bg = thumb.style.backgroundImage || '';
          const match = bg.match(/url\("?([^"\)]+)"?\)/);
          if (match) {
            src = match[1];
          }
        }
        if (!src) return;

        if (thumb.getAttribute('data-printflow-injected') === 'true') {
          // Sync checkbox status dynamically
          const container = thumb.parentElement?.querySelector('.printflow-checkbox-container');
          if (container) {
            const cb = container.querySelector('input') as HTMLInputElement;
            if (cb) {
              cb.checked = this.selectedIds.has(src);
            }
          }
          return;
        }
        thumb.setAttribute('data-printflow-injected', 'true');

        const imageSelectionId = src;
        const wrapper = thumb.parentElement as HTMLElement;
        if (!wrapper) return;
        
        wrapper.style.position = 'relative';
        wrapper.classList.add('printflow-selectable-message');

        const container = document.createElement('div');
        container.className = 'printflow-checkbox-container grouped';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'printflow-checkbox';
        checkbox.checked = this.selectedIds.has(imageSelectionId);
        checkbox.dataset.messageId = imageSelectionId;

        checkbox.addEventListener('change', async (e) => {
          const target = e.target as HTMLInputElement;
          if (target.checked) {
            this.selectedIds.add(imageSelectionId);
            wrapper.classList.add('printflow-message-selected');
            logToUI('info', `Viewer thumbnail checked: index=${idx}`);
            
            try {
              container.style.opacity = '0.5';
              const extImg = await this.extractViewerImage(imageSelectionId, thumb, idx);
              if (extImg) {
                this.extractedCache.set(imageSelectionId, extImg);
                logToUI('info', `Cached viewer image successfully: ${extImg.width}x${extImg.height}px`);
              }
            } catch (err: any) {
              logToUI('error', `Caching failed for viewer image`, err);
            } finally {
              container.style.opacity = '1';
            }
          } else {
            this.selectedIds.delete(imageSelectionId);
            this.extractedCache.delete(imageSelectionId);
            wrapper.classList.remove('printflow-message-selected');
            logToUI('info', `Viewer thumbnail unchecked: index=${idx}`);
          }

          if (this.onSelectionChangeCallback) {
            this.onSelectionChangeCallback(Array.from(this.selectedIds));
          }
        });

        container.appendChild(checkbox);
        wrapper.appendChild(container);
      } catch (err) {
        logToUI('error', `Error injecting checkbox in media viewer thumbnail ${idx}`, err);
      }
    });
  }

  // Extract a single image from the media viewer carousel thumbnail
  private async extractViewerImage(id: string, img: HTMLElement, idx: number): Promise<ExtractedImage | null> {
    let src = '';
    if (img.tagName.toLowerCase() === 'img') {
      src = img.getAttribute('src') || '';
    } else {
      const bg = img.style.backgroundImage || '';
      const match = bg.match(/url\("?([^"\)]+)"?\)/);
      if (match) {
        src = match[1];
      }
    }
    if (!src) return null;

    const width = img.getBoundingClientRect().width || 100;
    const height = img.getBoundingClientRect().height || 100;

    const base64Data = await this.imgToBase64(img);
    if (!base64Data) {
      logToUI('error', `Failed to extract base64 from viewer image index ${idx}`);
      return null;
    }

    const cleanId = id.replace(/[^\w-]/g, '');
    const name = `viewer_img_${cleanId.substring(Math.max(0, cleanId.length - 20))}_${idx}.jpg`;

    return {
      id,
      src: base64Data,
      width,
      height,
      name,
      timestamp: Date.now(),
      sender: 'WhatsApp Viewer',
      platform: 'whatsapp',
    };
  }
}
