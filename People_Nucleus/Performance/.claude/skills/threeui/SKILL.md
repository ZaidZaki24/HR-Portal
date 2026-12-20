---
name: threeui
description: Use ThreeUI (threeui.com, npm @designcodeio/threeui) — copy-ready Three.js / WebGL React components: animated backgrounds, fields, shader buttons, text effects and full landing templates. Covers install, imports, the shared mode/hue/saturation/brightness props, asset copying, Next.js dynamic import, performance and where (rarely) it belongs in this app. Use when asked for a 3D, WebGL or shader background, hero, or effect button, or when ThreeUI is mentioned.
---

# ThreeUI (`@designcodeio/threeui`)

ThreeUI Community by Meng To / Design+Code. Checked at **1.2.0** (5 Oct 2026). Code MIT; bundled fonts SIL OFL 1.1; see the package's `ASSET-LICENSES.md`. Browse: https://threeui.com · Source: https://github.com/MengTo/threeui.

Peer deps: `react >=18 <20`, `react-dom >=18 <20`, **`three >=0.149 <1`**. Three.js was approved with ThreeUI on 5 Oct 2026.

```bash
npm i --save-exact @designcodeio/threeui@1.2.0 three@0.186.1   # installed in web/ (approved 5 Oct 2026)
```

Pro components (`npx @designcodeio/threeui-cli add …`) need a paid account with OAuth login. Don't use them without the owner's approval of the licence.

## Use

```tsx
import { NebulaBackground } from '@designcodeio/threeui/components/NebulaBackground'; // subpath: smallest import graph
import '@designcodeio/threeui/style.css';                                              // once, in the root layout
```

Most components share one prop set:

```ts
type NeuformIsolatedEffectProps = {
  mode?: 'light' | 'dark';   // default 'dark'
  hue?: number;              // default 0: rotate toward the brand colour
  saturation?: number;       // default 1
  brightness?: number;       // default 1
  className?: string;
  style?: CSSProperties;
};
```

Some take a `variant` (e.g. `PerformanceGauges`), and the full-document ones (`JapaneseTowerLandscape`, `LandscapeScene`, `Sketchbook`, landing pages) take `sourceUrl` / `assetBaseUrl`. Those load runtime files from root-relative URLs: copy what they need from `node_modules/@designcodeio/threeui/lib-dist/assets/` (47 MB in total; copy only what the chosen component uses) to `public/`, or point `assetBaseUrl` at where you put them.

Check props in `node_modules/@designcodeio/threeui/lib-dist/package-components/<Name>.d.ts`, which re-exports from `lib-dist/shaders/…`.

### Next.js

WebGL needs the browser. Load lazily, client side, only where used:

```tsx
'use client';
import dynamic from 'next/dynamic';

const Backdrop = dynamic(
  () => import('@designcodeio/threeui/components/FlowField').then(m => m.FlowField),
  { ssr: false, loading: () => <div className="absolute inset-0 bg-background" /> },
);

export function SignInBackdrop() {
  return <Backdrop mode="dark" hue={210} saturation={0.6} brightness={0.7} className="absolute inset-0 -z-10" />;
}
```

## The 103 Community components

- **Backgrounds and fields** (most useful here): `FlowField`, `TopoField`, `TopologyField`, `DataField`, `VoidField`, `ExpanseField`, `CloudField`, `ConstellationField`, `DotMatrixBackground`, `NebulaBackground`, `RibbonFieldBackground`, `FluidFieldBackground`, `LiquidFormBackground`, `OrbitalSphereBackground`, `WarpFieldBackground`, `StreamConvergenceBackground`, `EmeraldHorizonBackground`, `BellFieldBackground`, `CondensationBackground`, `ElementsBackground`, `CrtBackground`, `ParticleDrift`, `ParticleNetwork`, `ConnectivityGraph`, `InterfaceLines`, `HalftoneFlow`, `AmberHalftone`, `LogicCoreField`, `DimensionalField`, `PortalFieldCollection`, `GatewayFlow`, `StructureFlowCollection`, `DefenseLines`, `EmberStorm`, `FluxVortex`.
- **Buttons and CTAs**: `ThinkingButton`, `GenerateButton`, `LiquidMetalButton`, `PlasmaButton`, `IgnitionButton`, `InductionButton`, `TactileButton`, `LaunchButton`, `DotBorderButton`, `SpinningBorderButton`, `GradientPillButton`, `CircleButtons`, `RectangleButtons`, `ShaderButtons`, `GradientCta`, `GradientBeamCta`, `GlassmorphismCta`, `FloatingDotsCta`, `SlidingTextCta`, `LumenCta`, `SparkBadge`, `SkeuomorphicToggle`, `SkeuomorphicToggleCollection`.
- **Type and text**: `NeonTypography`, `OutlineTypeflow`, `ParticleWordmark`, `AudioWordmark`, `MorphingGlyphCloud`, `TypographyVortexCanvas`, `TextAnimationCollection`, `TextPathStudies`, `CharacterWave`, `GalleryHeading`.
- **Loaders and panels**: `UplinkLoader`, `DiagnosticsPanel`, `PerformanceGauges` (car-dashboard gauges; decorative, see below), `PredictiveArcCanvas`, `AnimatedTopDock`.
- **Scenes, studies, galleries, full pages** (not for this app): `BrandOrbs`, `GlobeCollection`, `GenerativeTree`, `KoiStudies`, `ClothStudy`, `WovenCloth`, `BallStudy`, `RippleStudy`, `WireframeForms`, `LaserCollection`, `ElementsCollection`, `SemanticBloom`, `LandscapeScene`, `JapaneseTowerLandscape`, `TempleNightScene`, `BookshelfScene`, `SylvaHero`, `SylvaLivingWorldScene`, `Gallery`, `CharacterCarousel`, `CharacterFilmstrip`, `BestsellersBookShowcase`, `EngravedCertificate`, `EditorialIntroSection`, `NewsletterFooterSection`, `CompleteShelfLandingPage`, `KageLandingPage`, `MengToSketchbookLandingPage`, `Sketchbook`, `ThreeUIIntro`.

## Where it belongs in this app (rarely)

ThreeUI is built for landing pages. This app is a work tool, so:

- **Allowed:** the sign-in page backdrop; one empty state (e.g. "no goals yet") at low brightness; possibly a release or year-end announcement screen. One component per screen, behind content, `brightness` ≤ 0.8, `saturation` ≤ 0.7, `hue` matched to the Jazz palette.
- **Not allowed:** anywhere with goals, scorecards, ratings or pay data; inside Teams; as a replacement for shadcn/ui buttons in forms. `ThinkingButton` / `GenerateButton` are tempting for agent actions, but the action button must stay a normal accessible button: put the effect on a decorative layer behind it, if at all.
- **Never show real figures in `PerformanceGauges`, `DiagnosticsPanel` or `PredictiveArcCanvas`.** They are canned visuals; a KPI rendered as a speedometer invites misreading. Real data uses the charting approach in the `dataviz` skill.
- Pause or unmount when off screen; stop entirely under `prefers-reduced-motion: reduce` and show a static gradient instead.
- Measure: open the screen on a laptop without a dedicated GPU. If the main thread drops frames while typing in the sign-in form, remove the backdrop.
