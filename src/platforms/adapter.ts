import { ExtractedImage } from '../types';

export interface PlatformAdapter {
  platformId: string;
  detectPlatform(): boolean;
  injectCheckboxes(onSelectionChange: (selectedIds: string[]) => void): void;
  removeCheckboxes(): void;
  extractImages(selectedIds: string[]): Promise<ExtractedImage[]>;
}
