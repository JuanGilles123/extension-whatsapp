import JSZip from 'jszip';
import { ExtractedImage } from '../types';

export async function downloadImagesZip(images: ExtractedImage[]): Promise<Blob> {
  const zip = new JSZip();
  const nameCounts: Record<string, number> = {};

  images.forEach((img, idx) => {
    // Generate simple sequential names or preserve platform suggested names
    let filename = img.name;
    
    // Ensure clean alphanumeric filenames with correct extension
    if (!filename) {
      filename = `imagen_${String(idx + 1).padStart(3, '0')}.jpg`;
    }

    // Resolve duplicate names
    if (nameCounts[filename]) {
      nameCounts[filename]++;
      const dotIdx = filename.lastIndexOf('.');
      if (dotIdx !== -1) {
        filename = `${filename.substring(0, dotIdx)}_${nameCounts[filename]}${filename.substring(dotIdx)}`;
      } else {
        filename = `${filename}_${nameCounts[filename]}`;
      }
    } else {
      nameCounts[filename] = 1;
    }

    // Split out base64 header
    const commaIdx = img.src.indexOf(',');
    if (commaIdx !== -1) {
      const base64Content = img.src.substring(commaIdx + 1);
      zip.file(filename, base64Content, { base64: true });
    }
  });

  return zip.generateAsync({ type: 'blob' });
}
