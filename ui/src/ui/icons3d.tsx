// 3D tool icons that lucide lacks (Guy, s66: every 3D tool drawn in 3D),
// in lucide's style and box so they sit with its Cylinder, Cone, Box and
// Pyramid: 24 x 24, round line ends, currentColor.

import type { SVGProps } from 'react';

type P = { size?: number; strokeWidth?: number } & Omit<SVGProps<SVGSVGElement>, 'stroke'>;

function Svg({ size = 24, strokeWidth = 2, children, ...rest }: P & { children: React.ReactNode }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      {children}
    </svg>
  );
}

/** A pentagonal prism, the same top and height as lucide's Cylinder. */
export function Prism3D(p: P) {
  return (
    <Svg {...p}>
      <path d="M12 8 L20.56 5.93 L17.29 2.57 L6.71 2.57 L3.44 5.93 Z" />
      <path d="M3.44 5.93 V19.93 L12 22 L20.56 19.93 V5.93 M12 8 V22" />
    </Svg>
  );
}

/** A ball cut as a world map: gores from pole to pole (the wizard's default). */
export function Ball3D(p: P) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="10" />
      <ellipse cx="12" cy="12" rx="5" ry="10" />
      <path d="M12 2 V22" />
    </Svg>
  );
}

/** An icosahedron (the 20 face polyhedron) seen down a corner. */
export function Polyhedron3D(p: P) {
  return (
    <Svg {...p}>
      <path d="M12 2 L20.66 7 V17 L12 22 L3.34 17 V7 Z" />
      <path d="M12 7.5 L16.2 15 H7.8 Z" />
      <path d="M12 2 V7.5 M3.34 7 L12 7.5 L20.66 7 M20.66 7 L16.2 15 L20.66 17 M16.2 15 L12 22 L7.8 15 M3.34 17 L7.8 15 L3.34 7" />
    </Svg>
  );
}

/** A flat sheet seen from above at an angle: a fat diamond (Guy, s66). */
export function Plane3D(p: P) {
  return (
    <Svg {...p}>
      <path d="M12 5.5 L22.5 12 L12 18.5 L1.5 12 Z" />
    </Svg>
  );
}

/** Align centres in 3D (s66): a small cube in the middle of a big one. The
 *  big one's edges stop short of the small one, so no lines cross. */
export function AlignCentre3D(p: P) {
  return (
    <Svg {...p}>
      <path d="M12 2 L20.66 7 V17 L12 22 L3.34 17 V7 Z" />
      <path d="M12 18 V22 M6.8 9 L3.34 7 M17.2 9 L20.66 7" />
      <path d="M12 8 L15.46 10 V14 L12 16 L8.54 14 V10 Z M12 12 V16 M12 12 L8.54 10 M12 12 L15.46 10" />
    </Svg>
  );
}

/** Show dimensions (s66): the tree's eye (lucide's Eye / EyeOff, exactly),
 *  with a two-headed arrow at its side, drawn in the 22 px box and 1.1 px
 *  line of the Shaded and X-ray cubes beside it (Guy: one size, one style). */
export function DimsEye({ off }: { off?: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <g transform="translate(-0.9 2.85) scale(0.68)" strokeWidth={1.1 / 0.68}>
        {off ? (
          <>
            <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
            <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
            <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
            <path d="m2 2 20 20" />
          </>
        ) : (
          <>
            <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
            <circle cx="12" cy="12" r="3" />
          </>
        )}
      </g>
      <path d="M19.2 4 V18 M17.2 6.2 L19.2 4 L21.2 6.2 M17.2 15.8 L19.2 18 L21.2 15.8" />
    </svg>
  );
}
