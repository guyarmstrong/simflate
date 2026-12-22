// Ways to make a ball from flat sheet (Guy, s66): the Ball tool's wizard
// (click once) and the top bar.

import type { BallMethod, Solid } from '../model/solids';

export interface BallField {
  key: 'sides' | 'rows' | 'top' | 'chamfer';
  label: string;
  unit: string;
  lo: number;
  hi: number;
  /** Shown as a share in % (stored 0 to 1). */
  pct?: boolean;
  title: string;
}

export interface BallMethodInfo {
  id: BallMethod;
  name: string;
  line: string;
  fields: BallField[];
  /** What picking it sets (sizes stay). */
  start: Partial<Solid>;
  /** Flat: no height (two discs). */
  flat?: boolean;
  /** Taken out of the wizard (Guy, s66); balls already drawn this way still work. */
  retired?: boolean;
  /** Height as a share of the diameter when picked. */
  tall?: number;
}

const sides = (lo: number, title: string, label = 'Sides'): BallField => ({ key: 'sides', label, unit: '', lo, hi: 64, title });

export const BALL_METHODS: BallMethodInfo[] = [
  {
    id: 'circles',
    retired: true,
    name: 'Two circles',
    line: 'Two discs welded round the rim: the classic pillow',
    fields: [sides(12, 'Corners round the rim: more is rounder')],
    start: { sides: 48 },
    flat: true,
  },
  {
    id: 'drum',
    name: 'Drum',
    line: 'A band, a cone chamfer each side, two end discs',
    fields: [
      sides(12, 'Panels round: each ring is one rolled sheet'),
      { key: 'top', label: 'Ends', unit: '%', lo: 0, hi: 95, pct: true, title: "The flat ends' size, as a share of the band: 0 makes the chamfers meet in points" },
      { key: 'chamfer', label: 'Chamfer', unit: '%', lo: 5, hi: 50, pct: true, title: "Each chamfer's height, as a share of the whole height" },
    ],
    // Equal proportions, 45 degree chamfers (Guy, s66): the side view is a
    // regular octagon, ends and band each 41% of the diameter, as tall as wide.
    start: { sides: 24, top: Math.SQRT2 - 1, chamfer: 1 - Math.SQRT1_2 },
    tall: 1,
  },
  {
    id: 'rings',
    name: 'Rings',
    line: 'Stacked rolled rings and two caps, like latitudes',
    fields: [sides(12, 'Panels round: each ring is one rolled sheet'), { key: 'rows', label: 'Rings', unit: '', lo: 1, hi: 12, title: 'Rings between the two caps' }],
    start: { sides: 24, rows: 4 },
  },
  {
    id: 'map',
    name: 'World map',
    line: 'Gores from pole to pole, like a peeled orange',
    fields: [sides(3, 'Gores round: each one piece, welded pole to pole', 'Gores'), { key: 'rows', label: 'Rows', unit: '', lo: 2, hi: 32, title: 'Panels down each gore: more is rounder' }],
    start: { sides: 8, rows: 8 },
  },
  {
    id: 'quarters',
    retired: true,
    name: 'Quarters',
    line: 'Four gores: an orange in quarters',
    fields: [{ key: 'rows', label: 'Rows', unit: '', lo: 2, hi: 32, title: 'Panels down each quarter: more is rounder' }],
    start: { rows: 8 },
  },
  {
    id: 'tennis',
    name: 'Tennis ball',
    line: 'Two matching U pieces, one wavy seam',
    fields: [],
    start: {},
  },
  {
    id: 'football',
    name: 'Football',
    line: '12 pentagons and 20 hexagons',
    fields: [],
    start: {},
  },
  {
    id: 'geodesic',
    name: 'Geodesic',
    line: 'Triangles: 20, or split to 60',
    fields: [{ key: 'rows', label: 'Split', unit: '', lo: 0, hi: 1, title: '0: 20 triangles (icosahedron); 1: 60 triangles' }],
    start: { rows: 1 },
  },
];

/** The ways offered in the wizard and the top bar. */
export const BALL_CHOICES = BALL_METHODS.filter((m) => !m.retired);

export const ballMethod = (s: Pick<Solid, 'method'>) => BALL_METHODS.find((m) => m.id === (s.method ?? 'drum'))!;
