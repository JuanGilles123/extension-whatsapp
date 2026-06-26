import { ExtractedImage, PageSize, ImageDistribution, PrintSettings } from '../types';

export interface PositionedImage {
  image: ExtractedImage;
  pageIndex: number;
  x: number; // in points
  y: number; // in points
  width: number; // in points
  height: number; // in points
  borderX?: number; // cutting border for stickers
  borderY?: number;
  borderWidth?: number;
  borderHeight?: number;
  metadata?: {
    text: string;
    x: number;
    y: number;
    fontSize: number;
    align: 'center' | 'left';
  }[];
}

export interface LayoutResult {
  pages: {
    pageIndex: number;
    images: PositionedImage[];
  }[];
  totalPages: number;
  pageSizePoints: { width: number; height: number };
}

// Convert cm to points (1 inch = 2.54 cm = 72 points)
export function cmToPoints(cm: number): number {
  return (cm / 2.54) * 72;
}

export function getPageDimensions(size: PageSize): { width: number; height: number } {
  switch (size) {
    case 'letter':
      return { width: 612, height: 792 }; // 8.5" x 11"
    case 'legal':
      return { width: 612, height: 1008 }; // 8.5" x 14"
    case 'a4':
      return { width: 595, height: 842 }; // 210mm x 297mm (approx)
  }
}

export function computeLayout(images: ExtractedImage[], settings: PrintSettings): LayoutResult {
  const pageDims = getPageDimensions(settings.pageSize);
  const W = pageDims.width;
  const H = pageDims.height;
  const M = settings.margins;
  const S = settings.spacing;

  const Wu = W - 2 * M;
  const Hu = H - 2 * M;

  const pages: { pageIndex: number; images: PositionedImage[] }[] = [];

  if (settings.distribution === 'stickers') {
    // Sticker layout mode
    const stickerSizePt = cmToPoints(settings.stickerSize);
    
    // Fit as many columns and rows as possible
    // C * size + (C - 1) * S <= Wu  => C * (size + S) - S <= Wu => C <= (Wu + S) / (size + S)
    const cols = Math.max(1, Math.floor((Wu + S) / (stickerSizePt + S)));
    const rows = Math.max(1, Math.floor((Hu + S) / (stickerSizePt + S)));
    const stickersPerPage = cols * rows;

    const totalPages = Math.ceil(images.length / stickersPerPage);

    // Calculate actual grid box size and offsets to center it on the page
    const gridW = cols * stickerSizePt + (cols - 1) * S;
    const gridH = rows * stickerSizePt + (rows - 1) * S;
    const startX = M + (Wu - gridW) / 2;
    const startY = M + (Hu - gridH) / 2;

    for (let p = 0; p < totalPages; p++) {
      const pageImages: PositionedImage[] = [];
      const startIdx = p * stickersPerPage;
      const pageSlice = images.slice(startIdx, startIdx + stickersPerPage);

      pageSlice.forEach((img, idx) => {
        const row = Math.floor(idx / cols);
        const col = idx % cols;

        const cellX = startX + col * (stickerSizePt + S);
        const cellY = startY + row * (stickerSizePt + S);

        // Fit image inside sticker bounding box maintaining aspect ratio
        const imgAR = img.width / img.height;
        let wScaled = stickerSizePt;
        let hScaled = stickerSizePt;

        if (imgAR > 1) {
          // Landscape image: fit width, scale height
          hScaled = stickerSizePt / imgAR;
        } else {
          // Portrait image: fit height, scale width
          wScaled = stickerSizePt * imgAR;
        }

        // Apply individual image scale
        const imageScale = img.scale || 1.0;
        wScaled = wScaled * imageScale;
        hScaled = hScaled * imageScale;

        // Center inside the sticker box
        const x = cellX + (stickerSizePt - wScaled) / 2;
        const y = cellY + (stickerSizePt - hScaled) / 2;

        const positioned: PositionedImage = {
          image: img,
          pageIndex: p,
          x,
          y,
          width: wScaled,
          height: hScaled,
          borderX: cellX,
          borderY: cellY,
          borderWidth: stickerSizePt,
          borderHeight: stickerSizePt,
        };

        // Option to draw image index number on top of stickers if enabled
        if (settings.numberImages) {
          positioned.metadata = [
            {
              text: `#${startIdx + idx + 1}`,
              x: cellX + 4,
              y: cellY + 12,
              fontSize: 8,
              align: 'left',
            },
          ];
        }

        pageImages.push(positioned);
      });

      pages.push({ pageIndex: p, images: pageImages });
    }

    return {
      pages,
      totalPages,
      pageSizePoints: pageDims,
    };
  } else {
    // Standard grid layouts: 1, 2, 4, 6, 9, 12 images per page
    const distNum = settings.distribution as number;
    let rows = 1;
    let cols = 1;

    switch (distNum) {
      case 1:
        rows = 1; cols = 1;
        break;
      case 2:
        rows = 2; cols = 1; // 2 stacked vertically
        break;
      case 4:
        rows = 2; cols = 2;
        break;
      case 6:
        rows = 3; cols = 2;
        break;
      case 9:
        rows = 3; cols = 3;
        break;
      case 12:
        rows = 4; cols = 3;
        break;
    }

    const imagesPerPage = rows * cols;
    const totalPages = Math.ceil(images.length / imagesPerPage);

    // Grid calculations
    const cellW = (Wu - (cols - 1) * S) / cols;
    const cellH = (Hu - (rows - 1) * S) / rows;

    for (let p = 0; p < totalPages; p++) {
      const pageImages: PositionedImage[] = [];
      const startIdx = p * imagesPerPage;
      const pageSlice = images.slice(startIdx, startIdx + imagesPerPage);

      pageSlice.forEach((img, idx) => {
        const r = Math.floor(idx / cols);
        const c = idx % cols;

        const cellX = M + c * (cellW + S);
        const cellY = M + r * (cellH + S);

        // Reserve space at the bottom of the cell for metadata if active
        // 12pt for text + 4pt spacing = 16pt total
        const textReservation = settings.showMetadata || settings.numberImages ? 16 : 0;
        const activeCellH = cellH - textReservation;

        // Fit image inside active cell area keeping aspect ratio
        const imgAR = img.width / img.height;
        const cellAR = cellW / activeCellH;
        let wScaled = cellW;
        let hScaled = activeCellH;

        if (imgAR > cellAR) {
          // Width limited
          hScaled = cellW / imgAR;
        } else {
          // Height limited
          wScaled = activeCellH * imgAR;
        }

        // Apply individual image scale
        const imageScale = img.scale || 1.0;
        wScaled = wScaled * imageScale;
        hScaled = hScaled * imageScale;

        // Center inside active cell area
        const x = cellX + (cellW - wScaled) / 2;
        const y = cellY + (activeCellH - hScaled) / 2;

        const positioned: PositionedImage = {
          image: img,
          pageIndex: p,
          x,
          y,
          width: wScaled,
          height: hScaled,
        };

        // Construct metadata if requested
        const metaList: PositionedImage['metadata'] = [];
        let metaText = '';

        if (settings.numberImages) {
          metaText += `#${startIdx + idx + 1} `;
        }
        if (settings.showMetadata) {
          // Format timestamp into simple date/time
          const dateStr = new Date(img.timestamp).toLocaleDateString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
          const senderName = img.sender ? `${img.sender.substring(0, 10)}` : 'Img';
          metaText += `[${senderName} - ${dateStr}]`;
        }

        if (metaText) {
          metaList.push({
            text: metaText.trim(),
            x: cellX + cellW / 2,
            y: cellY + cellH - 4, // 4pt offset from cell bottom
            fontSize: Math.max(7, Math.min(9, cellW / 22)), // responsive font size
            align: 'center',
          });
          positioned.metadata = metaList;
        }

        pageImages.push(positioned);
      });

      pages.push({ pageIndex: p, images: pageImages });
    }

    return {
      pages,
      totalPages,
      pageSizePoints: pageDims,
    };
  }
}
