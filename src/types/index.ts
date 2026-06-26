export interface ExtractedImage {
  id: string;
  src: string; // base64 encoded image data
  width: number;
  height: number;
  name: string;
  timestamp: number;
  sender?: string;
  platform: string;
  scale?: number; // individual image scale multiplier (default 1.0)
}

export type PageSize = 'letter' | 'legal' | 'a4';

export type ImageDistribution = 1 | 2 | 4 | 6 | 9 | 12 | 'stickers';

export interface PrintSettings {
  pageSize: PageSize;
  distribution: ImageDistribution;
  showMetadata: boolean;
  numberImages: boolean;
  stickerSize: number; // size in cm, e.g., 5
  spacing: number; // spacing between images in points, e.g., 10
  margins: number; // page margin in points, e.g., 36 (0.5 inch)
}

export interface LogMessage {
  level: 'info' | 'warn' | 'error';
  message: string;
  timestamp: number;
  context?: any;
}
