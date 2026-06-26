import { jsPDF } from 'jspdf';
import { ExtractedImage, PrintSettings } from '../types';
import { computeLayout, getPageDimensions } from './layoutEngine';

export async function generatePDF(images: ExtractedImage[], settings: PrintSettings): Promise<jsPDF> {
  const pageDims = getPageDimensions(settings.pageSize);
  
  // Create jsPDF instance using points (pt)
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: [pageDims.width, pageDims.height]
  });

  const layout = computeLayout(images, settings);

  layout.pages.forEach((page, pIdx) => {
    if (pIdx > 0) {
      doc.addPage([pageDims.width, pageDims.height], 'portrait');
    }

    page.images.forEach((posImg) => {
      // 1. Draw sticker/cut borders if present
      if (
        settings.distribution === 'stickers' &&
        posImg.borderX !== undefined &&
        posImg.borderY !== undefined &&
        posImg.borderWidth !== undefined &&
        posImg.borderHeight !== undefined
      ) {
        doc.setDrawColor(203, 213, 225); // Slate 300
        doc.setLineWidth(0.5);
        // Draw cutting guides (dashed/dotted or very light solid border)
        doc.rect(
          posImg.borderX,
          posImg.borderY,
          posImg.borderWidth,
          posImg.borderHeight
        );
      }

      // 2. Add the image itself
      try {
        // jsPDF addImage automatically handles data URIs (base64)
        doc.addImage(
          posImg.image.src,
          'JPEG',
          posImg.x,
          posImg.y,
          posImg.width,
          posImg.height
        );
      } catch (err) {
        console.error(`[PrintFlow] Failed to draw image in PDF:`, posImg.image.id, err);
        // Draw placeholder text if image fails
        doc.setDrawColor(239, 68, 68); // Red 500
        doc.rect(posImg.x, posImg.y, posImg.width, posImg.height);
        doc.setFontSize(8);
        doc.setTextColor(239, 68, 68);
        doc.text('Error cargando imagen', posImg.x + 5, posImg.y + 15);
      }

      // 3. Render metadata if present
      if (posImg.metadata) {
        posImg.metadata.forEach((meta) => {
          doc.setFontSize(meta.fontSize);
          doc.setTextColor(71, 85, 105); // Slate 600
          
          if (meta.align === 'center') {
            doc.text(meta.text, meta.x, meta.y, { align: 'center' });
          } else {
            doc.text(meta.text, meta.x, meta.y);
          }
        });
      }
    });
  });

  return doc;
}

export async function generatePDFBlob(images: ExtractedImage[], settings: PrintSettings): Promise<Blob> {
  const doc = await generatePDF(images, settings);
  return doc.output('blob');
}

export async function printDirect(images: ExtractedImage[], settings: PrintSettings): Promise<void> {
  const blob = await generatePDFBlob(images, settings);
  const blobUrl = URL.createObjectURL(blob);

  // We open a new window containing the PDF blob URL, which triggers print immediately
  const printWindow = window.open(blobUrl, '_blank');
  if (printWindow) {
    printWindow.addEventListener('load', () => {
      // Small timeout to ensure PDF viewer loads
      setTimeout(() => {
        printWindow.print();
        // Revoke the object URL after print dialog is closed (or after a delay)
        setTimeout(() => {
          URL.revokeObjectURL(blobUrl);
        }, 60000); // 1 minute delay
      }, 500);
    });
  } else {
    throw new Error('No se pudo abrir la ventana de impresión. Compruebe si tiene activado el bloqueo de popups.');
  }
}
