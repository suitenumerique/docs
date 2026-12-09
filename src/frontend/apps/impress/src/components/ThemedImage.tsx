import Image, { ImageProps } from 'next/image';

import { useCunninghamTheme } from '@/cunningham';

/**
 * An image of the theme customization: `dark` overrides its props (usually
 * `src`) when the dark color scheme is active.
 */
export type ThemedImageType = ImageProps & {
  dark?: Partial<ImageProps>;
};

type ThemedImageProps = ThemedImageType & {
  /** Read by the callers to show the title next to the image. */
  withTitle?: boolean;
};

export const ThemedImage = ({
  dark,
  withTitle: _withTitle,
  ...props
}: ThemedImageProps) => {
  const colorScheme = useCunninghamTheme((state) => state.colorScheme);

  return <Image {...props} {...(colorScheme === 'dark' ? dark : undefined)} />;
};
