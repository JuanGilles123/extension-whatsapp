// Background Service Worker (Manifest V3)

chrome.runtime.onInstalled.addListener(() => {
  console.log('[PrintFlow] Extension installed successfully.');
  
  // Set Side Panel behavior: open the side panel when the user clicks the extension action icon.
  if (chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === 'function') {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
      .then(() => {
        console.log('[PrintFlow] Side panel behavior set to open on action click.');
      })
      .catch((error) => {
        console.error('[PrintFlow] Failed to set side panel behavior:', error);
      });
  }
});

// Listener for background actions
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { action, payload } = message;

  switch (action) {
    case 'GET_ACTIVE_TAB':
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs && tabs[0]) {
          sendResponse({ tab: tabs[0] });
        } else {
          sendResponse({ tab: null });
        }
      });
      return true; // Keep channel open
      
    case 'PING_BACKGROUND':
      sendResponse({ status: 'active' });
      break;

    default:
      // Forward selection changes or logs if needed
      break;
  }
  return true;
});
