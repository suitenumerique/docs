import { css, keyframes } from 'styled-components';

import { Box, BoxType } from '@/components/Box';

const shimmer = keyframes`
  0% {
    background-position: -1000px 0;
  }
  100% {
    background-position: 1000px 0;
  }
`;

type SkeletonLineProps = Partial<BoxType>;

type SkeletonCircleProps = Partial<BoxType>;

export const SkeletonLine = ({ $css, ...props }: SkeletonLineProps) => {
  return (
    <Box
      $width="100%"
      $height="16px"
      $css={css`
        background: linear-gradient(
          90deg,
          var(--c--contextuals--background--semantic--overlay--primary) 0%,
          var(--c--contextuals--background--semantic--overlay--primary-hover)
            50%,
          var(--c--contextuals--background--semantic--overlay--primary) 100%
        );
        background-size: 1000px 100%;
        animation: ${shimmer} 2s infinite linear;
        border-radius: 4px;
        ${$css}
      `}
      {...props}
    />
  );
};

export const SkeletonCircle = ({ $css, ...props }: SkeletonCircleProps) => {
  return (
    <Box
      $width="32px"
      $height="32px"
      $css={css`
        background: linear-gradient(
          90deg,
          var(--c--contextuals--background--semantic--overlay--primary) 0%,
          var(--c--contextuals--background--semantic--overlay--primary-hover)
            50%,
          var(--c--contextuals--background--semantic--overlay--primary) 100%
        );
        background-size: 1000px 100%;
        animation: ${shimmer} 2s infinite linear;
        border-radius: 50%;
        ${$css}
      `}
      {...props}
    />
  );
};
