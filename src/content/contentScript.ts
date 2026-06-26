import { getActiveAdapter } from '../platforms';
import { logToUI } from '../utils/logger';

logToUI('info', 'Content script loaded and ready.');

let isSelectionActive = false;
const adapter = getActiveAdapter();

// Listen for messages from the side panel or background service worker
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { action, payload } = message;
  logToUI('info', `Content script received action: ${action}`, payload);

  switch (action) {
    case 'PING':
      sendResponse({ status: 'pong', platform: adapter.platformId });
      break;

    case 'ACTIVATE_SELECTION':
      if (!isSelectionActive) {
        isSelectionActive = true;
        try {
          adapter.injectCheckboxes((selectedIds) => {
            logToUI('info', `Selection changed, current selected count: ${selectedIds.length}`);
            chrome.runtime.sendMessage({
              action: 'SELECTION_CHANGED',
              payload: { selectedIds }
            }).catch(err => {
              logToUI('warn', 'Failed to send selection change message, receiver might be closed', err);
            });
          });
          sendResponse({ success: true, active: true });
        } catch (error: any) {
          logToUI('error', 'Error activating selection', error);
          sendResponse({ success: false, error: error.message });
        }
      } else {
        sendResponse({ success: true, active: true });
      }
      break;

    case 'DEACTIVATE_SELECTION':
      if (isSelectionActive) {
        isSelectionActive = false;
        try {
          adapter.removeCheckboxes();
          sendResponse({ success: true, active: false });
        } catch (error: any) {
          logToUI('error', 'Error deactivating selection', error);
          sendResponse({ success: false, error: error.message });
        }
      } else {
        sendResponse({ success: true, active: false });
      }
      break;

    case 'GET_SELECTION_STATUS':
      sendResponse({ active: isSelectionActive });
      break;

    case 'EXTRACT_SELECTED':
      if (!payload || !payload.selectedIds || payload.selectedIds.length === 0) {
        logToUI('warn', 'Extraction triggered but no selected IDs were found.');
        sendResponse({ success: false, error: 'No image IDs provided for extraction.' });
        return true;
      }

      logToUI('info', `Starting extraction for ${payload.selectedIds.length} images...`);
      
      adapter.extractImages(payload.selectedIds)
        .then((extractedImages) => {
          logToUI('info', `Successfully extracted ${extractedImages.length} images.`);
          sendResponse({ success: true, images: extractedImages });
        })
        .catch((error: any) => {
          logToUI('error', 'Extraction failed with error', error);
          sendResponse({ success: false, error: error.message });
        });

      return true; // Keep channel open for async response

  }
  return false;
});
