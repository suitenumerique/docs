import type { ThemedImageType } from '@/components/ThemedImage';

type Imagetype = ThemedImageType & {
  withTitle: boolean;
};

export interface HeaderType {
  logo?: Imagetype;
  icon?: Imagetype;
}
