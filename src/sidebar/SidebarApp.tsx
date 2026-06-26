import React, { useState, useEffect, useRef } from 'react';
import {
  Settings,
  Image as ImageIcon,
  FileText,
  Trash2,
  ArrowUp,
  ArrowDown,
  Printer,
  Download,
  CheckSquare,
  Square,
  RefreshCw,
  Sparkles,
  Layers,
  ChevronLeft,
  ChevronRight,
  User,
  Calendar,
  AlertTriangle
} from 'lucide-react';
import { ExtractedImage, PrintSettings, PageSize, ImageDistribution, LogMessage } from '../types';
import { generatePDFBlob, printDirect } from '../pdf/pdfGenerator';
import { downloadImagesZip } from '../utils/zipUtils';

const DEFAULT_SETTINGS: PrintSettings = {
  pageSize: 'letter',
  distribution: 4,
  showMetadata: true,
  numberImages: false,
  stickerSize: 5,
  spacing: 10,
  margins: 36
};

export default function SidebarApp() {
  const [activeTab, setActiveTab] = useState<'images' | 'settings' | 'preview'>('images');
  const [isSelectionActive, setIsSelectionActive] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [extractedImages, setExtractedImages] = useState<ExtractedImage[]>([]);
  const [settings, setSettings] = useState<PrintSettings>(DEFAULT_SETTINGS);
  const [activeTabId, setActiveTabId] = useState<number | null>(null);
  const [platform, setPlatform] = useState<string>('');
  const [isConnecting, setIsConnecting] = useState(true);
  const [statusText, setStatusText] = useState<string>('Buscando chat compatible...');
  const [previewPage, setPreviewPage] = useState<number>(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [logs, setLogs] = useState<LogMessage[]>([]);
  const [isLogConsoleExpanded, setIsLogConsoleExpanded] = useState(false);

  // 1. Connect with the active tab and establish connection
  const checkTabConnection = () => {
    setIsConnecting(true);
    setStatusText('Buscando chat compatible...');
    
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs && tabs[0]) {
        const tab = tabs[0];
        setActiveTabId(tab.id || null);

        // Ping the content script
        if (tab.id) {
          chrome.tabs.sendMessage(tab.id, { action: 'PING' }, (response) => {
            if (chrome.runtime.lastError || !response) {
              console.warn('[PrintFlow] Could not reach content script:', chrome.runtime.lastError);
              setPlatform('');
              setIsSelectionActive(false);
              setStatusText('Por favor, abre WhatsApp Web o Telegram Web para iniciar.');
              setIsConnecting(false);
            } else {
              setPlatform(response.platform);
              setStatusText(`Detectado: ${response.platform === 'whatsapp' ? 'WhatsApp' : response.platform === 'telegram' ? 'Telegram' : 'Web'}`);
              setIsConnecting(false);

              // Get current selection status
              chrome.tabs.sendMessage(tab.id!, { action: 'GET_SELECTION_STATUS' }, (statusRes) => {
                if (statusRes) {
                  setIsSelectionActive(statusRes.active);
                }
              });
            }
          });
        } else {
          setIsConnecting(false);
        }
      } else {
        setIsConnecting(false);
        setStatusText('No se encontró pestaña activa.');
      }
    });
  };

  useEffect(() => {
    checkTabConnection();

    // Listen for tab updates
    const tabUpdateListener = (_tabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      if (changeInfo.status === 'complete') {
        checkTabConnection();
      }
    };

    // Listen for tab activation
    const tabActivateListener = () => {
      checkTabConnection();
    };

    chrome.tabs.onUpdated.addListener(tabUpdateListener);
    chrome.tabs.onActivated.addListener(tabActivateListener);

    return () => {
      chrome.tabs.onUpdated.removeListener(tabUpdateListener);
      chrome.tabs.onActivated.removeListener(tabActivateListener);
    };
  }, []);

  // 2. Load settings from storage
  useEffect(() => {
    chrome.storage.local.get(['printSettings'], (result) => {
      if (result.printSettings) {
        setSettings(result.printSettings);
      }
    });
  }, []);

  // Save settings on change
  const saveSettings = (newSettings: PrintSettings) => {
    setSettings(newSettings);
    chrome.storage.local.set({ printSettings: newSettings });
  };

  // 3. Listen to messages from content script (Selection changes and logs)
  useEffect(() => {
    const messageListener = (message: any) => {
      if (message.action === 'SELECTION_CHANGED') {
        setSelectedIds(message.payload.selectedIds);
      } else if (message.action === 'LOG_MESSAGE') {
        setLogs((prev) => [message.payload, ...prev].slice(0, 100));
      }
    };
    chrome.runtime.onMessage.addListener(messageListener);
    return () => chrome.runtime.onMessage.removeListener(messageListener);
  }, []);

  // 4. Selection Actions
  const toggleSelectionMode = () => {
    if (!activeTabId) return;

    const action = isSelectionActive ? 'DEACTIVATE_SELECTION' : 'ACTIVATE_SELECTION';
    setIsProcessing(true);

    chrome.tabs.sendMessage(activeTabId, { action }, (response) => {
      setIsProcessing(false);
      if (chrome.runtime.lastError || !response || !response.success) {
        console.error('[PrintFlow] Failed to toggle selection:', chrome.runtime.lastError || response?.error);
        alert('Error al alternar modo de selección. Asegúrese de recargar la página del chat.');
      } else {
        setIsSelectionActive(response.active);
        if (!response.active) {
          setSelectedIds([]);
        }
      }
    });
  };

  const extractSelectedImages = () => {
    if (!activeTabId || selectedIds.length === 0) return;

    setIsProcessing(true);
    setStatusText('Extrayendo imágenes...');

    chrome.tabs.sendMessage(
      activeTabId,
      { action: 'EXTRACT_SELECTED', payload: { selectedIds } },
      (response) => {
        setIsProcessing(false);
        checkTabConnection(); // restore platform display

        if (chrome.runtime.lastError || !response || !response.success) {
          console.error('[PrintFlow] Extraction failed:', chrome.runtime.lastError || response?.error);
          alert('Ocurrió un error al extraer las imágenes. Inténtelo de nuevo.');
        } else {
          // Merge images to avoid duplicate id
          const newImages = response.images as ExtractedImage[];
          setExtractedImages((prev) => {
            const merged = [...prev];
            newImages.forEach((newImg) => {
              const existsIdx = merged.findIndex((m) => m.id === newImg.id);
              if (existsIdx !== -1) {
                merged[existsIdx] = newImg;
              } else {
                merged.push(newImg);
              }
            });
            return merged;
          });

          // Deactivate selection mode after extraction
          chrome.tabs.sendMessage(activeTabId, { action: 'DEACTIVATE_SELECTION' }, () => {
            setIsSelectionActive(false);
            setSelectedIds([]);
          });

          // Redirect to images tab
          setActiveTab('images');
        }
      }
    );
  };

  // 5. Image List Management
  const deleteImage = (idx: number) => {
    setExtractedImages((prev) => prev.filter((_, i) => i !== idx));
  };

  const clearAllImages = () => {
    if (window.confirm('¿Está seguro de eliminar todas las imágenes cargadas en el panel?')) {
      setExtractedImages([]);
      setSelectedIds([]);
      // Force deactivate selection mode
      if (activeTabId && isSelectionActive) {
        chrome.tabs.sendMessage(activeTabId, { action: 'DEACTIVATE_SELECTION' }, () => {
          setIsSelectionActive(false);
        });
      }
    }
  };

  const moveImage = (index: number, direction: number) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= extractedImages.length) return;

    setExtractedImages((prev) => {
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[nextIndex];
      copy[nextIndex] = temp;
      return copy;
    });
  };

  const updateImageScale = (index: number, scale: number) => {
    setExtractedImages((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], scale };
      return copy;
    });
  };

  const reverseOrder = () => {
    setExtractedImages((prev) => [...prev].reverse());
  };

  const sortByDate = () => {
    setExtractedImages((prev) =>
      [...prev].sort((a, b) => a.timestamp - b.timestamp)
    );
  };

  // 6. Outputs
  const handleDownloadZIP = async () => {
    if (extractedImages.length === 0) return;
    setIsProcessing(true);
    try {
      const zipBlob = await downloadImagesZip(extractedImages);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `printflow_${Date.now()}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      alert('Error al generar el archivo ZIP.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownloadPDF = async () => {
    if (extractedImages.length === 0) return;
    setIsProcessing(true);
    try {
      const pdfBlob = await generatePDFBlob(extractedImages, settings);
      const url = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `printflow_${Date.now()}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      alert('Error al generar el PDF.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePrint = async () => {
    if (extractedImages.length === 0) return;
    setIsProcessing(true);
    try {
      await printDirect(extractedImages, settings);
    } catch (err: any) {
      console.error(err);
      alert(err.message || 'Error al iniciar la impresión.');
    } finally {
      setIsProcessing(false);
    }
  };

  // 7. Preview Helpers
  const getLayoutGridProps = (): { rows: number; cols: number; count: number } => {
    if (settings.distribution === 'stickers') {
      // Approximate columns/rows for visual representation
      return { rows: 5, cols: 3, count: 15 };
    }
    const distNum = settings.distribution as number;
    switch (distNum) {
      case 1: return { rows: 1, cols: 1, count: 1 };
      case 2: return { rows: 2, cols: 1, count: 2 };
      case 4: return { rows: 2, cols: 2, count: 4 };
      case 6: return { rows: 3, cols: 2, count: 6 };
      case 9: return { rows: 3, cols: 3, count: 9 };
      case 12: return { rows: 4, cols: 3, count: 12 };
      default: return { rows: 2, cols: 2, count: 4 };
    }
  };

  const gridProps = getLayoutGridProps();
  const totalPagesComputed = settings.distribution === 'stickers' 
    ? Math.ceil(extractedImages.length / gridProps.count)
    : Math.ceil(extractedImages.length / (settings.distribution as number));

  const getCurrentPageImages = (): (ExtractedImage | null)[] => {
    const imagesPerPage = gridProps.count;
    const startIdx = previewPage * imagesPerPage;
    const items: (ExtractedImage | null)[] = [];

    for (let i = 0; i < imagesPerPage; i++) {
      const img = extractedImages[startIdx + i];
      items.push(img || null);
    }
    return items;
  };

  // Estimate PDF size in MB (very rough estimate, base64 is ~33% larger than raw data, so we scale it)
  const estimateFileSize = (): string => {
    let bytes = 0;
    extractedImages.forEach((img) => {
      const base64Len = img.src.length - (img.src.indexOf(',') + 1);
      bytes += base64Len * 0.75; // raw binary bytes estimate
    });
    // Add PDF structure overhead estimation
    bytes += extractedImages.length * 1024; // 1KB per image overhead
    
    if (bytes === 0) return '0 KB';
    const kb = bytes / 1024;
    if (kb < 1024) {
      return `${kb.toFixed(1)} KB`;
    }
    return `${(kb / 1024).toFixed(2)} MB`;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative' }}>
      
      {/* 1. Header and Connection Status */}
      <div style={{ padding: '12px', borderBottom: '1px solid var(--border-color)', background: 'rgba(15, 23, 42, 0.9)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{ background: 'linear-gradient(135deg, #06b6d4, #8b5cf6)', width: '28px', height: '28px', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Printer size={16} color="#0f172a" strokeWidth={2.5} />
            </div>
            <div>
              <h1 style={{ fontSize: '15px', fontWeight: 700, letterSpacing: '-0.02em', background: 'linear-gradient(to right, #22d3ee, #a78bfa)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>PrintFlow</h1>
              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Pro Importer v1.0</span>
            </div>
          </div>
          <button onClick={checkTabConnection} className="icon-btn" title="Recomprobar conexión">
            <RefreshCw size={14} className={isConnecting ? 'spin-anim' : ''} />
          </button>
        </div>
        
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '8px', fontSize: '11px', background: 'rgba(255,255,255,0.03)', padding: '6px 8px', borderRadius: '4px', border: '1px solid rgba(255,255,255,0.04)' }}>
          <div style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: platform ? 'var(--success)' : 'var(--error)' }}></div>
          <span style={{ color: platform ? 'var(--text-secondary)' : 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{statusText}</span>
        </div>
      </div>

      {/* 2. Selection Control Banner (sticky below header) */}
      {platform && (
        <div className="action-banner">
          <div className="banner-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)' }}>Modo Selección:</span>
              <span style={{ fontSize: '11px', padding: '1px 6px', borderRadius: '10px', backgroundColor: isSelectionActive ? 'rgba(6,182,212,0.15)' : 'rgba(255,255,255,0.05)', color: isSelectionActive ? 'var(--primary)' : 'var(--text-muted)' }}>
                {isSelectionActive ? 'ACTIVO' : 'APAGADO'}
              </span>
            </div>
            
            <button 
              onClick={toggleSelectionMode} 
              className={`btn ${isSelectionActive ? 'btn-danger' : 'btn-primary'}`}
              disabled={isProcessing}
            >
              {isSelectionActive ? <Square size={13} /> : <CheckSquare size={13} />}
              {isSelectionActive ? 'Cancelar' : 'Seleccionar'}
            </button>
          </div>

          {isSelectionActive && (
            <div className="banner-row" style={{ marginTop: '4px', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '8px' }}>
              <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                Seleccionadas: <strong style={{ color: 'var(--primary)' }}>{selectedIds.length}</strong>
              </span>
              <button 
                onClick={extractSelectedImages} 
                className="btn btn-primary"
                disabled={selectedIds.length === 0 || isProcessing}
                style={{ background: 'linear-gradient(135deg, #06b6d4, #0891b2)' }}
              >
                <Sparkles size={13} />
                Extraer ({selectedIds.length})
              </button>
            </div>
          )}
        </div>
      )}

      {/* 3. Navigation Tabs */}
      <div className="tabs-container">
        <button className={`tab-btn ${activeTab === 'images' ? 'active' : ''}`} onClick={() => setActiveTab('images')}>
          <ImageIcon size={14} style={{ verticalAlign: 'middle', marginRight: '4px' }} />
          Imágenes ({extractedImages.length})
        </button>
        <button className={`tab-btn ${activeTab === 'settings' ? 'active' : ''}`} onClick={() => setActiveTab('settings')}>
          <Settings size={14} style={{ verticalAlign: 'middle', marginRight: '4px' }} />
          Diseño
        </button>
        <button className={`tab-btn ${activeTab === 'preview' ? 'active' : ''}`} onClick={() => setActiveTab('preview')}>
          <FileText size={14} style={{ verticalAlign: 'middle', marginRight: '4px' }} />
          Imprimir
        </button>
      </div>

      {/* 4. Tab Contents */}
      <div style={{ flex: 1, overflow: 'hidden', background: '#0b0f19' }}>
        
        {/* A. IMAGES TAB */}
        {activeTab === 'images' && (
          <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
            {extractedImages.length > 0 && (
              <div style={{ display: 'flex', gap: '8px', padding: '10px 12px', borderBottom: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.01)' }}>
                <button onClick={reverseOrder} className="btn btn-secondary" style={{ flex: 1, padding: '4px 8px', fontSize: '11px' }}>
                  Invertir
                </button>
                <button onClick={sortByDate} className="btn btn-secondary" style={{ flex: 1, padding: '4px 8px', fontSize: '11px' }}>
                  Ordenar Fecha
                </button>
                <button onClick={clearAllImages} className="btn btn-danger" style={{ padding: '4px 8px', fontSize: '11px' }}>
                  Limpiar Todo
                </button>
              </div>
            )}

            {extractedImages.length === 0 ? (
              <div className="empty-state">
                <ImageIcon size={44} strokeWidth={1} />
                <p style={{ fontWeight: 600 }}>Sin imágenes extraídas</p>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)', maxWidth: '200px' }}>
                  {platform 
                    ? 'Haz clic en "Seleccionar" arriba, marca las imágenes en el chat y pulsa "Extraer".' 
                    : 'Abre WhatsApp Web o Telegram Web para comenzar a importar imágenes.'}
                </p>
              </div>
            ) : (
              <div className="card-list" style={{ flex: 1 }}>
                {extractedImages.map((img, idx) => (
                  <div key={img.id} className="image-card">
                    <span style={{ position: 'absolute', top: '-4px', left: '-4px', width: '18px', height: '18px', borderRadius: '50%', backgroundColor: 'var(--primary)', color: '#0b0f19', fontSize: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', border: '2px solid #0b0f19' }}>
                      {idx + 1}
                    </span>
                    
                    <div className="image-thumbnail-container">
                      <img src={img.src} alt={img.name} className="image-thumbnail" />
                    </div>
                    
                    <div className="image-info">
                      <div className="image-name">{img.name}</div>
                      <div className="image-meta">
                        {img.sender && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', marginRight: '8px' }}>
                            <User size={10} /> {img.sender.substring(0, 8)}
                          </span>
                        )}
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                          <Calendar size={10} /> {new Date(img.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <div className="image-resolution" style={{ marginRight: '8px' }}>
                        {img.width} x {img.height} px
                      </div>
                      <div style={{ marginTop: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Escala:</span>
                        <input 
                          type="range" 
                          min="0.5" 
                          max="2.0" 
                          step="0.05"
                          value={img.scale || 1.0}
                          onChange={(e) => updateImageScale(idx, parseFloat(e.target.value))}
                          style={{ flex: 1, accentColor: 'var(--primary)', height: '4px', cursor: 'pointer' }}
                        />
                        <span style={{ fontSize: '10px', color: 'var(--primary)', width: '28px', textAlign: 'right', fontWeight: 'bold' }}>
                          {Math.round((img.scale || 1.0) * 100)}%
                        </span>
                      </div>
                    </div>

                    <div className="image-actions">
                      <button onClick={() => moveImage(idx, -1)} disabled={idx === 0} className="icon-btn" title="Subir">
                        <ArrowUp size={13} />
                      </button>
                      <button onClick={() => moveImage(idx, 1)} disabled={idx === extractedImages.length - 1} className="icon-btn" title="Bajar">
                        <ArrowDown size={13} />
                      </button>
                      <button onClick={() => deleteImage(idx)} className="icon-btn icon-btn-danger" title="Eliminar de la lista">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* B. SETTINGS TAB */}
        {activeTab === 'settings' && (
          <div className="settings-container">
            <div className="settings-section">
              <span className="settings-title">Diseño de Impresión</span>
              
              <div className="form-group">
                <label>Tamaño de Papel</label>
                <select 
                  className="select-control"
                  value={settings.pageSize}
                  onChange={(e) => saveSettings({ ...settings, pageSize: e.target.value as PageSize })}
                >
                  <option value="letter">Carta (Letter)</option>
                  <option value="legal">Oficio (Legal)</option>
                  <option value="a4">A4</option>
                </select>
              </div>

              <div className="form-group">
                <label>Distribución por Página</label>
                <select 
                  className="select-control"
                  value={settings.distribution}
                  onChange={(e) => {
                    const val = e.target.value;
                    const distribution = val === 'stickers' ? 'stickers' : parseInt(val) as ImageDistribution;
                    saveSettings({ ...settings, distribution });
                  }}
                >
                  <option value={1}>1 Imagen por hoja</option>
                  <option value={2}>2 Imágenes por hoja</option>
                  <option value={4}>4 Imágenes por hoja</option>
                  <option value={6}>6 Imágenes por hoja</option>
                  <option value={9}>9 Imágenes por hoja</option>
                  <option value={12}>12 Imágenes por hoja</option>
                  <option value="stickers">Modo Sticker (Optimizado)</option>
                </select>
              </div>
            </div>

            {settings.distribution === 'stickers' && (
              <div className="settings-section" style={{ borderLeft: '2px solid var(--primary)', paddingLeft: '10px', background: 'rgba(6,182,212,0.02)', padding: '10px' }}>
                <span className="settings-title" style={{ fontSize: '11px' }}>Opciones de Stickers</span>
                
                <div className="form-group">
                  <label>Tamaño del Sticker</label>
                  <div className="slider-group">
                    <input 
                      type="range" 
                      min="3" 
                      max="10" 
                      step="0.5"
                      value={settings.stickerSize}
                      onChange={(e) => saveSettings({ ...settings, stickerSize: parseFloat(e.target.value) })}
                    />
                    <span className="slider-val">{settings.stickerSize} cm</span>
                  </div>
                </div>
              </div>
            )}

            <div className="settings-section">
              <span className="settings-title">Márgenes y Espaciado</span>
              
              <div className="form-group">
                <label>Espacio entre Imágenes</label>
                <div className="slider-group">
                  <input 
                    type="range" 
                    min="0" 
                    max="50" 
                    step="2"
                    value={settings.spacing}
                    onChange={(e) => saveSettings({ ...settings, spacing: parseInt(e.target.value) })}
                  />
                  <span className="slider-val">{settings.spacing} pt</span>
                </div>
              </div>

              <div className="form-group">
                <label>Margen de Hoja</label>
                <div className="slider-group">
                  <input 
                    type="range" 
                    min="18" 
                    max="72" 
                    step="6"
                    value={settings.margins}
                    onChange={(e) => saveSettings({ ...settings, margins: parseInt(e.target.value) })}
                  />
                  <span className="slider-val">{settings.margins} pt</span>
                </div>
              </div>
            </div>

            <div className="settings-section">
              <span className="settings-title">Elementos Adicionales</span>
              
              <div className="form-row">
                <label htmlFor="showMetaCheck">Mostrar Remitente y Fecha</label>
                <input 
                  type="checkbox" 
                  id="showMetaCheck" 
                  checked={settings.showMetadata}
                  onChange={(e) => saveSettings({ ...settings, showMetadata: e.target.checked })}
                  style={{ width: '16px', height: '16px', accentColor: 'var(--primary)' }}
                />
              </div>

              <div className="form-row">
                <label htmlFor="numberCheck">Numerar Imágenes (#)</label>
                <input 
                  type="checkbox" 
                  id="numberCheck" 
                  checked={settings.numberImages}
                  onChange={(e) => saveSettings({ ...settings, numberImages: e.target.checked })}
                  style={{ width: '16px', height: '16px', accentColor: 'var(--primary)' }}
                />
              </div>
            </div>
          </div>
        )}

        {/* C. PREVIEW & EXPORT TAB */}
        {activeTab === 'preview' && (
          <div className="preview-container">
            {extractedImages.length === 0 ? (
              <div className="empty-state">
                <AlertTriangle size={44} style={{ color: 'var(--text-muted)' }} />
                <p style={{ fontWeight: 600 }}>Cargue imágenes primero</p>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Extrae imágenes en la primera pestaña para poder ver la previsualización y exportar.
                </p>
              </div>
            ) : (
              <>
                {/* Visual grid layout miniature */}
                <div className="preview-box">
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '8px' }}>
                    Vista Previa (Pág. {previewPage + 1} de {Math.max(1, totalPagesComputed)})
                  </span>

                  <div 
                    className="preview-grid-mini"
                    style={{
                      gridTemplateColumns: `repeat(${gridProps.cols}, 1fr)`,
                      gridTemplateRows: `repeat(${gridProps.rows}, 1fr)`
                    }}
                  >
                    {getCurrentPageImages().map((img, cellIdx) => (
                      <div key={cellIdx} className="preview-cell-mini">
                        {img ? (
                          <img 
                            src={img.src} 
                            alt="" 
                            style={{ width: '100%', height: '100%', objectFit: 'contain' }} 
                          />
                        ) : (
                          <span style={{ fontSize: '9px', opacity: 0.2 }}>vacío</span>
                        )}
                      </div>
                    ))}
                  </div>

                  {totalPagesComputed > 1 && (
                    <div style={{ display: 'flex', gap: '20px', alignItems: 'center', marginTop: '10px' }}>
                      <button 
                        onClick={() => setPreviewPage(p => Math.max(0, p - 1))}
                        disabled={previewPage === 0}
                        className="icon-btn"
                      >
                        <ChevronLeft size={16} />
                      </button>
                      <span style={{ fontSize: '12px' }}>{previewPage + 1} / {totalPagesComputed}</span>
                      <button 
                        onClick={() => setPreviewPage(p => Math.min(totalPagesComputed - 1, p + 1))}
                        disabled={previewPage === totalPagesComputed - 1}
                        className="icon-btn"
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  )}
                </div>

                {/* Print/Export Stats */}
                <div className="preview-stats">
                  <div className="stat-card">
                    <div className="stat-val">{extractedImages.length}</div>
                    <div className="stat-lbl">Imágenes</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-val">{Math.max(1, totalPagesComputed)}</div>
                    <div className="stat-lbl">Hojas PDF</div>
                  </div>
                  <div className="stat-card" style={{ gridColumn: 'span 2' }}>
                    <div className="stat-val" style={{ fontSize: '15px' }}>{estimateFileSize()}</div>
                    <div className="stat-lbl">Peso Estimado</div>
                  </div>
                </div>

                {/* Main Action Buttons */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '8px' }}>
                  <button 
                    onClick={handlePrint}
                    className="btn btn-primary"
                    style={{ padding: '12px', fontSize: '14px', background: 'linear-gradient(135deg, #06b6d4, #0891b2)', width: '100%' }}
                    disabled={isProcessing}
                  >
                    <Printer size={18} />
                    Imprimir Directo
                  </button>

                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button 
                      onClick={handleDownloadPDF}
                      className="btn btn-secondary"
                      style={{ flex: 1, padding: '10px' }}
                      disabled={isProcessing}
                    >
                      <Download size={15} />
                      Guardar PDF
                    </button>
                    <button 
                      onClick={handleDownloadZIP}
                      className="btn btn-secondary"
                      style={{ flex: 1, padding: '10px' }}
                      disabled={isProcessing}
                    >
                      <Layers size={15} />
                      Descargar ZIP
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

      </div>

      {/* 5. Collapsible Log Console */}
      <div 
        style={{
          borderTop: '1px solid var(--border-color)',
          background: '#0d1321',
          zIndex: 9999,
          display: 'flex',
          flexDirection: 'column',
          maxHeight: isLogConsoleExpanded ? '200px' : '36px',
          height: isLogConsoleExpanded ? '200px' : '36px',
          transition: 'height 0.2s ease, max-height 0.2s ease'
        }}
      >
        <div 
          onClick={() => setIsLogConsoleExpanded(!isLogConsoleExpanded)}
          style={{
            padding: '8px 12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            cursor: 'pointer',
            background: 'rgba(255,255,255,0.02)',
            fontSize: '11px',
            fontWeight: 600,
            color: 'var(--text-secondary)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ 
              width: '8px', 
              height: '8px', 
              borderRadius: '50%', 
              backgroundColor: logs.some(l => l.level === 'error') ? 'var(--error)' : logs.some(l => l.level === 'warn') ? '#f59e0b' : 'var(--primary)' 
            }}></span>
            <span>Consola de Diagnóstico (Logs)</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {logs.filter(l => l.level === 'error').length > 0 && (
              <span style={{ fontSize: '9px', background: 'rgba(239, 68, 68, 0.15)', color: 'var(--error)', padding: '1px 4px', borderRadius: '3px' }}>
                {logs.filter(l => l.level === 'error').length} err
              </span>
            )}
            <span style={{ fontSize: '10px', background: 'rgba(255,255,255,0.05)', padding: '1px 5px', borderRadius: '3px' }}>
              {logs.length} logs
            </span>
            {isLogConsoleExpanded ? <ArrowDown size={12} /> : <ArrowUp size={12} />}
          </div>
        </div>

        {isLogConsoleExpanded && (
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px 12px', fontFamily: 'monospace', fontSize: '10px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '4px' }}>
              <button 
                onClick={(e) => { e.stopPropagation(); setLogs([]); }} 
                style={{ background: 'none', border: 'none', color: 'var(--primary)', cursor: 'pointer', fontSize: '9px' }}
              >
                Limpiar logs
              </button>
            </div>
            {logs.length === 0 ? (
              <span style={{ color: 'var(--text-muted)' }}>No hay eventos registrados aún...</span>
            ) : (
              logs.map((log, idx) => (
                <div key={idx} style={{ borderBottom: '1px solid rgba(255,255,255,0.02)', paddingBottom: '4px', wordBreak: 'break-all' }}>
                  <span style={{ color: log.level === 'error' ? 'var(--error)' : log.level === 'warn' ? '#f59e0b' : 'var(--primary)', fontWeight: 'bold', marginRight: '6px' }}>
                    [{log.level.toUpperCase()}]
                  </span>
                  <span style={{ color: 'var(--text-muted)', marginRight: '6px' }}>
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                  <span>{log.message}</span>
                  {log.context && (
                    <pre style={{ margin: '4px 0 0 0', padding: '4px', background: 'rgba(0,0,0,0.3)', borderRadius: '3px', color: '#a7f3d0', overflowX: 'auto', whiteSpace: 'pre-wrap' }}>
                      {log.context}
                    </pre>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Floating spinner on page-wide processing */}
      {isProcessing && (
        <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', background: 'rgba(11, 15, 25, 0.65)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 999999, backdropFilter: 'blur(3px)' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', background: 'var(--bg-card)', padding: '20px', borderRadius: '8px', border: '1px solid var(--primary)' }}>
            <RefreshCw size={24} className="spin-anim" style={{ color: 'var(--primary)' }} />
            <span style={{ fontSize: '13px', fontWeight: 500 }}>Procesando...</span>
          </div>
        </div>
      )}

      {/* Simple styling injection */}
      <style>{`
        .spin-anim {
          animation: spin 1s linear infinite;
        }
        @keyframes spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
