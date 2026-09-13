# 3D Scene Documentation

This project renders an interactive 3D outdoor scene using WebGL. The scene depicts an open green field with a central wooden pole surrounded by a circle of elevated white rectangular panels mounted on wooden support posts.

---

## 1. Scene Overview & Layout

- **Environment**: A vast outdoor grass terrain under a clear sky blue background (`rgb(0.53, 0.81, 0.92)`).
- **Coordinate System**: Right-handed 3D Cartesian coordinates with $Y$ as the vertical up-axis ($Y = 0$ is the grass level).
- **Center**: A wooden pole stands at the origin $(0, 0, 0)$.
- **Ring of Panels**: 12 identical white rectangular display panels are arranged symmetrically in a 360° circle at equal radial intervals ($\Delta\theta = 30^\circ$) facing directly towards the center pole.

---

## 2. Objects and Specifications

### 2.1 Ground Plane (Grass)
- **Geometry**: Quad plane mesh spanning **40m × 40m** positioned at $y = 0.0\text{m}$.
- **Material**: Procedurally generated grass texture with organic color variation and 1,500 rendered grass blade strokes, repeated 20 times across the surface.

### 2.2 Center Pole
- **Geometry**: 32-segment cylinder.
- **Dimensions**:
  - **Height**: 4.0m (spanning from $y = 0.0\text{m}$ to $y = 4.0\text{m}$, centered at $y = 2.0\text{m}$).
  - **Diameter**: 20cm (Radius = 0.10m).
- **Material**: Procedural wood grain texture with vertical grain noise and dark fibrous bark streaks.

### 2.3 Wooden Base Box (Center Pole Base)
- **Geometry**: 32-segment cylinder (pie-like cylindrical form).
- **Dimensions**:
  - **Height**: 40cm (0.40m, spanning from $y = 0.0\text{m}$ to $y = 0.40\text{m}$, centered at $y = 0.20\text{m}$).
  - **Radius**: 1.2m (Diameter = 2.4m) around the center pole.
- **Placement**: Placed on the grass at the origin $(0, 0, 0)$ enclosing the base of the center pole.
- **Material**: Procedural wood grain texture matching the center pole.

### 2.4 Surrounding White Rectangular Panels
- **Quantity**: 12 panels.
- **Geometry**: 3D box mesh.
- **Dimensions**:
  - **Width**: 1.8m
  - **Height**: 1.8m (vertical orientation)
  - **Thickness / Depth**: 20cm (0.20m)
- **Placement & Distance**:
  - Arranged at angles $\theta_i = i \times \frac{2\pi}{12}$ for $i = 0, 1, \dots, 11$.
  - **Front Face Distance**: Exactly **10.0m** from the center pole (box center is at radius $10.10\text{m}$).
  - **Elevation**: Lifted **30cm (0.30m)** above the grass.
  - **Vertical Bounds**: Bottom edge at $y = 0.30\text{m}$, top edge at $y = 2.10\text{m}$, center at $y = 1.20\text{m}$.
- **Orientation**: Rotated facing inward toward the center pole.
- **Material & Numbering**: Matte white procedural texture (`#f5f5f7`) with grey numbers (1 to 12) rendered on both the inner and outer faces, properly oriented and legible when viewed from either inside or outside the circle (edges remain plain matte white).

### 2.5 Mounting Support Poles
- **Quantity**: 24 poles (2 support poles per panel, attached to the left and right sides).
- **Geometry**: 24-segment cylinder.
- **Dimensions**:
  - **Height**: 2.20m (spanning from $y = -0.10\text{m}$ to $y = 2.10\text{m}$).
  - **Diameter**: 14cm (Radius = 0.07m).
  - **Offset**: Positioned at $\pm (\text{width}/2 + \text{radius}) = \pm 0.97\text{m}$ from panel center.
- **Ground Integration**: Poles extend **10cm into the grass** ($y = -0.10\text{m}$) and terminate flush with the panel top ($y = 2.10\text{m}$).
- **Material**: Procedural wood texture matching the center pole.

### 2.6 TMF8829 Sensor (Spotlight)
- **Placement**: Mounted hovering in air at $(x_{\text{sensor}}, 5.0\text{m}, z_{\text{sensor}})$, 5m above the ground with adjustable distance along the axis from the center pole ($0\text{m} \le R \le 10\text{m}$, default 1.5m) and position rotation around the center pole ($0^\circ \le \theta_{\text{pole}} \le 359^\circ$, default $45^\circ$).
- **Geometry**: Composed of an array of **48 horizontal $\times$ 32 vertical individual rectangular beams** (totaling 1,536 contiguous pyramid beams) originating from the apex at the sensor position $(x_{\text{sensor}}, 5.0\text{m}, z_{\text{sensor}})$ and directed towards Panel 1. The beams tile the outer pyramid volume seamlessly with no gaps in between.
- **Optical & Angular Specifications**:
  - **Beam & Pyramid Length**: Adjusted to **10.0m** maximum beam length measured individually per each beam along its ray direction, with all beams cut off at the grass level ($y = 0.0\text{m}$) so no beams extend below the ground.
  - **Foot Aspect Ratio**: 4:3 (width : height).
  - **Diagonal Field of View (FOV)**: 80° ($\theta_{\text{diag}} = 80^\circ$).
  - **Array Grid**: 48 columns $\times$ 32 rows of rectangular beams.
  - **Direction & Aim**: Pointed with adjustable sensor angle (horizontal/pitch) from $-120^\circ$ to $+120^\circ$ (default $-90^\circ$), sensor vertical angle from $-120^\circ$ to $+120^\circ$ (default $35^\circ$), orbital rotation around the center pole from $0^\circ$ to $359^\circ$ (default $45^\circ$), and rotation around its own vertical axis from $0^\circ$ to $359^\circ$ (default $175^\circ$).
- **Material & Appearance**: Alternating chessboard pattern with 5% color opacity (95% transparency, alpha = 0.05) using alternating light blue-ish (`rgba(135, 206, 250, 0.05)`) and silver-ish (`rgba(192, 192, 192, 0.05)`) colors with alpha blending.

### 2.7 TMF8829 Sensor Data Screen (Preview Image)
- **Placement**: Pinned to the **top-left corner** of the display screen (`top: 12px`, `left: 12px`).
- **Dimensions & Scaling**:
  - **Screen Width**: Exactly **18% of the overall screen width** (`width: 18vw`).
  - **Aspect Ratio**: 4:3 (`aspect-ratio: 4 / 3`).
  - **Grid & Resolution**: 48 columns $\times$ 32 rows of discrete pixels (1 pixel per sensor beam), upscaled to display resolution using nearest-neighbor pixelated rendering (`image-rendering: pixelated`).
- **Depth Mapping & Color Output**:
  - Each pixel represents one of the 1,536 sensor beams ($48 \times 32$) and calculates the exact Euclidean distance from the sensor apex to the first intersected surface (grass terrain, people, display panels, support/center poles, and base boxes).
  - **Grayscale Mapping**:
    - **$\le 5\text{cm}$ ($0.05\text{m}$)**: Pure **white** (`rgb(255, 255, 255)`).
    - **$\ge 11\text{m}$ ($11.0\text{m}$)**: Pure **black** (`rgb(0, 0, 0)`).
    - **Intermediate Ranges ($0.05\text{m} < d < 11.0\text{m}$)**: Linearly interpolated grayscale intensity ($I = \text{round}\left(255 \times \frac{11.0 - d}{10.95}\right)$).

---

## 3. Lighting & Shading

- **Shading Model**: Diffuse Lambertian reflection with normal matrix transformations in the vertex shader.
- **Ambient Lighting**: Soft daylight tint `vec3(0.35, 0.38, 0.40)`.
- **Directional Light**: Warm sun vector normalized from `(0.6, 1.0, 0.5)` with color `vec3(1.0, 0.98, 0.90)`.

---

## 4. Camera & Interactive Controls

The scene features an orbit camera with full manual mouse interaction and UI parameter controls:

### 4.1 Camera Interaction
- **Look / Orbit (Rotate)**:
  - **Action**: Hold **Left Mouse Button** and drag.
  - **Effect**: Rotates the camera viewpoint around the look-at target.
- **Pan**:
  - **Action**: Hold **Right Mouse Button**, **Middle Mouse Button**, or **Shift / Ctrl / Cmd + Left Mouse Button** and drag.
  - **Effect**: Translates the camera and look-at target along the view plane.
- **Zoom**:
  - **Action**: Scroll the **Mouse Wheel**.
  - **Effect**: Zooms in or out with smooth exponential scaling (clamped between 0.5m and 100.0m).

### 4.2 Interactive UI Panel & State Persistence
- **Controls & Sliders**:
  - **Beam Length**: Slider from 0.5m to 11.0m (default 10.0m).
  - **Beam Transparency**: Slider from 0% to 100% (default 95%).
  - **TMF8829 Sensor Distance**: Slider from 0.0m to 10.0m (default 1.5m).
  - **TMF8829 Sensor Angle**: Slider from -120° to +120° (default -90°).
  - **TMF8829 Sensor Vertical Angle**: Slider from -120° to +120° (default 35°).
  - **TMF8829 Sensor Rotation**: Slider from 0° to 359° (default 45°).
  - **TMF8829 Sensor Vertical Axis Rotation**: Slider from 0° to 359° (default 175°).
  - **Human 1 & 2 Distance / Height**: Sliders for radial distances (1.5m–9.5m) and heights (1.30m–2.00m).
  - **Show Spotlight Beams**: Checkbox to toggle the 3D rendering visibility of the sensor beams on and off (default enabled).
  - **Red Beam Person Markers**: Checkbox to toggle red hit markers on human models (default enabled).
- **Local Storage Persistence**:
  - All slider values and checkbox states are saved immediately to the browser's `localStorage` whenever adjusted by the user.
  - Saved values are automatically restored on the initial page load to provide a continuous, seamless user session.
