import { LogMessage } from '../types';

export function logToUI(level: 'info' | 'warn' | 'error', message: string, context?: any) {
  const contextStr = context 
    ? (context instanceof Error ? `${context.name}: ${context.message}\n${context.stack || ''}` : typeof context === 'object' ? JSON.stringify(context, null, 2) : String(context)) 
    : undefined;
  
  // Local console log
  if (level === 'info') {
    console.log(`[PrintFlow] ${message}`, context || '');
  } else if (level === 'warn') {
    console.warn(`[PrintFlow] ${message}`, context || '');
  } else {
    console.error(`[PrintFlow] ${message}`, context || '');
  }

  // Send message to the SidePanel UI
  try {
    chrome.runtime.sendMessage({
      action: 'LOG_MESSAGE',
      payload: {
        level,
        message,
        timestamp: Date.now(),
        context: contextStr
      } as LogMessage
    }).catch(() => {
      // Receiver may not be open, which is normal
    });
  } catch (e) {
    // Ignore runtime disconnected exceptions
  }
}
