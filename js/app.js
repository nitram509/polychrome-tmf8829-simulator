window.addEventListener('DOMContentLoaded', () => {
  const canvas = document.getElementById('glcanvas');
  const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');

  if (!gl) {
    alert('WebGL not supported by your browser');
    return;
  }

  // Vertex shader program
  const vsSource = `
    attribute vec4 aVertexPosition;
    attribute vec3 aVertexNormal;
    attribute vec2 aTextureCoord;

    uniform mat4 uModelMatrix;
    uniform mat4 uViewMatrix;
    uniform mat4 uProjectionMatrix;
    uniform mat3 uNormalMatrix;

    varying highp vec2 vTextureCoord;
    varying highp vec3 vLighting;

    void main(void) {
      gl_Position = uProjectionMatrix * uViewMatrix * uModelMatrix * aVertexPosition;
      vTextureCoord = aTextureCoord;

      // Lighting calculation
      vec3 ambientLight = vec3(0.35, 0.38, 0.4);
      vec3 directionalLightColor = vec3(1.0, 0.98, 0.9);
      vec3 directionalVector = normalize(vec3(0.6, 1.0, 0.5));

      vec3 transformedNormal = normalize(uNormalMatrix * aVertexNormal);
      float directional = max(dot(transformedNormal, directionalVector), 0.0);
      vLighting = ambientLight + (directionalLightColor * directional);
    }
  `;

  // Fragment shader program
  const fsSource = `
    varying highp vec2 vTextureCoord;
    varying highp vec3 vLighting;

    uniform sampler2D uSampler;

    void main(void) {
      highp vec4 texelColor = texture2D(uSampler, vTextureCoord);
      if (texelColor.a < 0.05) discard;
      gl_FragColor = vec4(texelColor.rgb * vLighting, texelColor.a);
    }
  `;

  function loadShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('An error occurred compiling the shaders: ' + gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function initShaderProgram(gl, vsSource, fsSource) {
    const vertexShader = loadShader(gl, gl.VERTEX_SHADER, vsSource);
    const fragmentShader = loadShader(gl, gl.FRAGMENT_SHADER, fsSource);

    const shaderProgram = gl.createProgram();
    gl.attachShader(shaderProgram, vertexShader);
    gl.attachShader(shaderProgram, fragmentShader);
    gl.linkProgram(shaderProgram);

    if (!gl.getProgramParameter(shaderProgram, gl.LINK_STATUS)) {
      console.error('Unable to initialize the shader program: ' + gl.getProgramInfoLog(shaderProgram));
      return null;
    }
    return shaderProgram;
  }

  const shaderProgram = initShaderProgram(gl, vsSource, fsSource);

  const programInfo = {
    program: shaderProgram,
    attribLocations: {
      vertexPosition: gl.getAttribLocation(shaderProgram, 'aVertexPosition'),
      vertexNormal: gl.getAttribLocation(shaderProgram, 'aVertexNormal'),
      textureCoord: gl.getAttribLocation(shaderProgram, 'aTextureCoord'),
    },
    uniformLocations: {
      projectionMatrix: gl.getUniformLocation(shaderProgram, 'uProjectionMatrix'),
      viewMatrix: gl.getUniformLocation(shaderProgram, 'uViewMatrix'),
      modelMatrix: gl.getUniformLocation(shaderProgram, 'uModelMatrix'),
      normalMatrix: gl.getUniformLocation(shaderProgram, 'uNormalMatrix'),
      sampler: gl.getUniformLocation(shaderProgram, 'uSampler'),
    },
  };

  // --- Procedural Texture Generators ---
  function createProceduralTexture(gl, width, height, drawFn, wrapMode = gl.REPEAT) {
    const offCanvas = document.createElement('canvas');
    offCanvas.width = width;
    offCanvas.height = height;
    const ctx = offCanvas.getContext('2d');
    drawFn(ctx, width, height);

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, offCanvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapMode);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapMode);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return texture;
  }

  // Generate realistic wood texture
  const woodTexture = createProceduralTexture(gl, 512, 1024, (ctx, width, height) => {
    ctx.fillStyle = '#8B5A2B';
    ctx.fillRect(0, 0, width, height);

    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    // Base wood grain noise
    function pseudoNoise(x, y) {
      const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      return n - Math.floor(n);
    }

    function smoothNoise(x, y) {
      const i = Math.floor(x);
      const j = Math.floor(y);
      const fx = x - i;
      const fy = y - j;
      const s = fx * fx * (3 - 2 * fx);
      const t = fy * fy * (3 - 2 * fy);

      const n00 = pseudoNoise(i, j);
      const n10 = pseudoNoise(i + 1, j);
      const n01 = pseudoNoise(i, j + 1);
      const n11 = pseudoNoise(i + 1, j + 1);

      const nx0 = n00 * (1 - s) + n10 * s;
      const nx1 = n01 * (1 - s) + n11 * s;
      return nx0 * (1 - t) + nx1 * t;
    }

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const u = x / width;
        const v = y / height;

        // Wood grain lines running vertically
        const grainCoord = (u * 30.0) + Math.sin(v * 20.0) * 1.5 + smoothNoise(u * 8.0, v * 2.0) * 8.0;
        const ring = (Math.sin(grainCoord) + 1.0) * 0.5;
        const fineGrain = smoothNoise(u * 120.0, v * 30.0) * 0.2;

        const factor = ring * 0.6 + fineGrain * 0.4;

        // Base wood color tone (rich warm wood)
        const baseR = 139 + (factor - 0.5) * 60;
        const baseG = 85 + (factor - 0.5) * 45;
        const baseB = 40 + (factor - 0.5) * 30;

        const idx = (y * width + x) * 4;
        data[idx] = Math.min(255, Math.max(0, baseR));
        data[idx + 1] = Math.min(255, Math.max(0, baseG));
        data[idx + 2] = Math.min(255, Math.max(0, baseB));
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);

    // Draw wood bark / fibrous streaks
    ctx.fillStyle = 'rgba(60, 30, 10, 0.15)';
    for (let i = 0; i < 40; i++) {
      const rx = Math.random() * width;
      const rw = Math.random() * 6 + 1;
      ctx.fillRect(rx, 0, rw, height);
    }
  });

  // Generate green grass texture
  const grassTexture = createProceduralTexture(gl, 512, 512, (ctx, width, height) => {
    ctx.fillStyle = '#3a7d28';
    ctx.fillRect(0, 0, width, height);

    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    for (let i = 0; i < data.length; i += 4) {
      const noise = (Math.random() - 0.5) * 35;
      data[i] = Math.min(255, Math.max(0, 48 + noise * 0.7));     // R
      data[i + 1] = Math.min(255, Math.max(0, 130 + noise * 1.2)); // G
      data[i + 2] = Math.min(255, Math.max(0, 35 + noise * 0.5));  // B
      data[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);

    // Draw fine grass blades details
    for (let i = 0; i < 1500; i++) {
      const x = Math.random() * width;
      const y = Math.random() * height;
      const len = Math.random() * 8 + 4;
      const angle = (Math.random() - 0.5) * 0.6 - Math.PI / 2;

      ctx.strokeStyle = Math.random() > 0.5 ? 'rgba(75, 175, 45, 0.6)' : 'rgba(30, 95, 20, 0.6)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
      ctx.stroke();
    }
  });

  // Generate numbered textures for rectangles
  function createNumberedTexture(gl, number) {
    return createProceduralTexture(gl, 512, 512, (ctx, width, height) => {
      // Matte white background
      ctx.fillStyle = '#f5f5f7';
      ctx.fillRect(0, 0, width, height);

      // Grey, clear number in the center (visible on both inside and outside faces)
      ctx.fillStyle = '#7a7e85';
      ctx.font = 'bold 240px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(number), width / 2, height / 2);
    }, gl.CLAMP_TO_EDGE);
  }

  // Generate solid color RGBA texture (e.g. for transparent objects)
  function createSolidColorTexture(gl, r, g, b, a) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0,
      gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([r, g, b, a])
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  // Generate human mannequin texture (matte dark slate)
  const humanTexture = createProceduralTexture(gl, 256, 256, (ctx, width, height) => {
    ctx.fillStyle = '#2d3238';
    ctx.fillRect(0, 0, width, height);

    // Subtle fabric / surface micro-texture
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    for (let i = 0; i < 400; i++) {
      const rx = Math.random() * width;
      const ry = Math.random() * height;
      ctx.fillRect(rx, ry, 2, 2);
    }
  });

  // --- Geometry Generators ---
  function createCylinder(radius, height, segments) {
    const positions = [];
    const normals = [];
    const texCoords = [];
    const indices = [];

    const halfH = height / 2;

    // Side wall
    for (let yStep = 0; yStep <= 1; yStep++) {
      const y = -halfH + yStep * height;
      const v = 1.0 - yStep;
      for (let s = 0; s <= segments; s++) {
        const theta = (s / segments) * 2 * Math.PI;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const u = s / segments;

        positions.push(radius * cosT, y, radius * sinT);
        normals.push(cosT, 0, sinT);
        texCoords.push(u * 2.0, v * 4.0); // wrap texture around and along height
      }
    }

    const ringCount = segments + 1;
    for (let s = 0; s < segments; s++) {
      const i0 = s;
      const i1 = s + 1;
      const i2 = s + ringCount;
      const i3 = s + ringCount + 1;

      indices.push(i0, i1, i2);
      indices.push(i1, i3, i2);
    }

    // Top cap
    let baseIndex = positions.length / 3;
    positions.push(0, halfH, 0);
    normals.push(0, 1, 0);
    texCoords.push(0.5, 0.5);

    for (let s = 0; s <= segments; s++) {
      const theta = (s / segments) * 2 * Math.PI;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      positions.push(radius * cosT, halfH, radius * sinT);
      normals.push(0, 1, 0);
      texCoords.push(0.5 + 0.5 * cosT, 0.5 + 0.5 * sinT);
    }

    for (let s = 0; s < segments; s++) {
      indices.push(baseIndex, baseIndex + 1 + s, baseIndex + 1 + ((s + 1) % (segments + 1)));
    }

    // Bottom cap
    baseIndex = positions.length / 3;
    positions.push(0, -halfH, 0);
    normals.push(0, -1, 0);
    texCoords.push(0.5, 0.5);

    for (let s = 0; s <= segments; s++) {
      const theta = (s / segments) * 2 * Math.PI;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      positions.push(radius * cosT, -halfH, radius * sinT);
      normals.push(0, -1, 0);
      texCoords.push(0.5 + 0.5 * cosT, 0.5 + 0.5 * sinT);
    }

    for (let s = 0; s < segments; s++) {
      indices.push(baseIndex, baseIndex + 1 + ((s + 1) % (segments + 1)), baseIndex + 1 + s);
    }

    return createMeshBuffers(gl, positions, normals, texCoords, indices);
  }

  function createPlane(size, uvRepeat) {
    const half = size / 2;
    const positions = [
      -half, 0, -half,
       half, 0, -half,
       half, 0,  half,
      -half, 0,  half,
    ];
    const normals = [
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
    ];
    const texCoords = [
      0, 0,
      uvRepeat, 0,
      uvRepeat, uvRepeat,
      0, uvRepeat,
    ];
    const indices = [
      0, 2, 1,
      0, 3, 2,
    ];
    return createMeshBuffers(gl, positions, normals, texCoords, indices);
  }

  // Human body primitive definitions for 3D volumetric mesh and collision ray intersection
  const humanPrimitives = [
    // 1. Head & Face (Top at y = 1.70m)
    { type: 'ellipsoid', cx: 0, cy: 1.585, cz: 0, rx: 0.085, ry: 0.115, rz: 0.098, latBands: 16, lonBands: 20 },
    { type: 'ellipsoid', cx: 0, cy: 1.565, cz: 0.095, rx: 0.016, ry: 0.024, rz: 0.02, latBands: 8, lonBands: 10 },
    { type: 'ellipsoid', cx: 0, cy: 1.505, cz: 0.060, rx: 0.040, ry: 0.028, rz: 0.045, latBands: 10, lonBands: 12 },

    // 2. Neck
    { type: 'segment', x1: 0, y1: 1.44, z1: 0, x2: 0, y2: 1.50, z2: 0, r1: 0.052, r2: 0.048, segments: 14 },

    // 3. Torso (Chest, Midsection, Pelvis)
    { type: 'ellipsoid', cx: 0, cy: 1.34, cz: 0, rx: 0.18, ry: 0.12, rz: 0.115, latBands: 14, lonBands: 18 },
    { type: 'ellipsoid', cx: 0, cy: 1.16, cz: 0, rx: 0.15, ry: 0.11, rz: 0.100, latBands: 14, lonBands: 18 },
    { type: 'ellipsoid', cx: 0, cy: 0.98, cz: 0, rx: 0.165, ry: 0.10, rz: 0.110, latBands: 14, lonBands: 18 },

    // 4. Arms & Hands (-1 and 1 for side)
    // Left & Right Shoulder joints
    { type: 'ellipsoid', cx: -0.20, cy: 1.39, cz: 0, rx: 0.052, ry: 0.052, rz: 0.052, latBands: 10, lonBands: 12 },
    { type: 'ellipsoid', cx: 0.20, cy: 1.39, cz: 0, rx: 0.052, ry: 0.052, rz: 0.052, latBands: 10, lonBands: 12 },
    // Left & Right Upper arms
    { type: 'segment', x1: -0.20, y1: 1.39, z1: 0, x2: -0.22, y2: 1.13, z2: 0, r1: 0.048, r2: 0.040, segments: 12 },
    { type: 'segment', x1: 0.20, y1: 1.39, z1: 0, x2: 0.22, y2: 1.13, z2: 0, r1: 0.048, r2: 0.040, segments: 12 },
    // Left & Right Elbow joints
    { type: 'ellipsoid', cx: -0.22, cy: 1.13, cz: 0, rx: 0.042, ry: 0.042, rz: 0.042, latBands: 10, lonBands: 12 },
    { type: 'ellipsoid', cx: 0.22, cy: 1.13, cz: 0, rx: 0.042, ry: 0.042, rz: 0.042, latBands: 10, lonBands: 12 },
    // Left & Right Forearms
    { type: 'segment', x1: -0.22, y1: 1.13, z1: 0, x2: -0.23, y2: 0.86, z2: 0.02, r1: 0.040, r2: 0.034, segments: 12 },
    { type: 'segment', x1: 0.22, y1: 1.13, z1: 0, x2: 0.23, y2: 0.86, z2: 0.02, r1: 0.040, r2: 0.034, segments: 12 },
    // Left & Right Wrists & Hands
    { type: 'ellipsoid', cx: -0.23, cy: 0.80, cz: 0.03, rx: 0.025, ry: 0.055, rz: 0.035, latBands: 10, lonBands: 12 },
    { type: 'ellipsoid', cx: 0.23, cy: 0.80, cz: 0.03, rx: 0.025, ry: 0.055, rz: 0.035, latBands: 10, lonBands: 12 },

    // 5. Legs & Feet (-1 and 1 for side)
    // Left & Right Hip joints
    { type: 'ellipsoid', cx: -0.10, cy: 0.92, cz: 0, rx: 0.070, ry: 0.070, rz: 0.070, latBands: 12, lonBands: 14 },
    { type: 'ellipsoid', cx: 0.10, cy: 0.92, cz: 0, rx: 0.070, ry: 0.070, rz: 0.070, latBands: 12, lonBands: 14 },
    // Left & Right Thighs (Upper legs)
    { type: 'segment', x1: -0.10, y1: 0.92, z1: 0, x2: -0.105, y2: 0.50, z2: 0, r1: 0.075, r2: 0.055, segments: 14 },
    { type: 'segment', x1: 0.10, y1: 0.92, z1: 0, x2: 0.105, y2: 0.50, z2: 0, r1: 0.075, r2: 0.055, segments: 14 },
    // Left & Right Knee joints
    { type: 'ellipsoid', cx: -0.105, cy: 0.50, cz: 0.005, rx: 0.055, ry: 0.055, rz: 0.055, latBands: 12, lonBands: 14 },
    { type: 'ellipsoid', cx: 0.105, cy: 0.50, cz: 0.005, rx: 0.055, ry: 0.055, rz: 0.055, latBands: 12, lonBands: 14 },
    // Left & Right Calves / Shins (Lower legs)
    { type: 'segment', x1: -0.105, y1: 0.50, z1: 0, x2: -0.105, y2: 0.10, z2: 0, r1: 0.055, r2: 0.042, segments: 14 },
    { type: 'segment', x1: 0.105, y1: 0.50, z1: 0, x2: 0.105, y2: 0.10, z2: 0, r1: 0.055, r2: 0.042, segments: 14 },
    // Left & Right Ankle joints
    { type: 'ellipsoid', cx: -0.105, cy: 0.10, cz: 0, rx: 0.042, ry: 0.042, rz: 0.042, latBands: 10, lonBands: 12 },
    { type: 'ellipsoid', cx: 0.105, cy: 0.10, cz: 0, rx: 0.042, ry: 0.042, rz: 0.042, latBands: 10, lonBands: 12 },
    // Left & Right Feet
    { type: 'ellipsoid', cx: -0.105, cy: 0.04, cz: 0.045, rx: 0.042, ry: 0.040, rz: 0.105, latBands: 12, lonBands: 14 },
    { type: 'ellipsoid', cx: 0.105, cy: 0.04, cz: 0.045, rx: 0.042, ry: 0.040, rz: 0.105, latBands: 12, lonBands: 14 },
  ];

  // Ray-ellipsoid intersection test
  function intersectRayEllipsoid(O, V, p) {
    const ox = (O[0] - p.cx) / p.rx;
    const oy = (O[1] - p.cy) / p.ry;
    const oz = (O[2] - p.cz) / p.rz;

    const vx = V[0] / p.rx;
    const vy = V[1] / p.ry;
    const vz = V[2] / p.rz;

    const a = vx * vx + vy * vy + vz * vz;
    if (a < 1e-9) return null;

    const b = 2 * (ox * vx + oy * vy + oz * vz);
    const c = ox * ox + oy * oy + oz * oz - 1.0;

    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;

    const sqrtDisc = Math.sqrt(disc);
    const t1 = (-b - sqrtDisc) / (2 * a);
    if (t1 > 1e-4) return t1;
    const t2 = (-b + sqrtDisc) / (2 * a);
    if (t2 > 1e-4) return t2;
    return null;
  }

  // Ray-vertical cylinder intersection test (with top cap)
  function intersectRayVerticalCylinder(O, V, cx, cz, radius, yMin, yMax) {
    const ox = O[0] - cx;
    const oz = O[2] - cz;
    const vx = V[0];
    const vz = V[2];

    let minT = Infinity;

    const a = vx * vx + vz * vz;
    if (a > 1e-9) {
      const b = 2 * (ox * vx + oz * vz);
      const c = ox * ox + oz * oz - radius * radius;
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const sqrtDisc = Math.sqrt(disc);
        const t1 = (-b - sqrtDisc) / (2 * a);
        if (t1 > 1e-4) {
          const y1 = O[1] + t1 * V[1];
          if (y1 >= yMin && y1 <= yMax) {
            minT = t1;
          }
        }
        if (minT === Infinity) {
          const t2 = (-b + sqrtDisc) / (2 * a);
          if (t2 > 1e-4) {
            const y2 = O[1] + t2 * V[1];
            if (y2 >= yMin && y2 <= yMax) {
              minT = t2;
            }
          }
        }
      }
    }

    // Top cap disk
    if (Math.abs(V[1]) > 1e-6) {
      const tTop = (yMax - O[1]) / V[1];
      if (tTop > 1e-4 && tTop < minT) {
        const xCap = ox + tTop * vx;
        const zCap = oz + tTop * vz;
        if (xCap * xCap + zCap * zCap <= radius * radius + 1e-6) {
          minT = tTop;
        }
      }
    }

    return minT < Infinity ? minT : null;
  }

  // Ray-oriented 3D bounding box intersection test
  function intersectRayBox(O, V, minB, maxB) {
    let tmin = -Infinity, tmax = Infinity;
    for (let i = 0; i < 3; i++) {
      const o = O[i];
      const v = V[i];
      if (Math.abs(v) < 1e-9) {
        if (o < minB[i] || o > maxB[i]) return null;
      } else {
        let t1 = (minB[i] - o) / v;
        let t2 = (maxB[i] - o) / v;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) return null;
      }
    }
    if (tmin > 1e-4) return tmin;
    if (tmax > 1e-4) return tmax;
    return null;
  }

  // Ray-cone frustum / segment intersection test
  function intersectRaySegment(O, V, p) {
    const dx = p.x2 - p.x1;
    const dy = p.y2 - p.y1;
    const dz = p.z2 - p.z1;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-5) return null;

    const ax = dx / len;
    const ay = dy / len;
    const az = dz / len;

    const dOx = O[0] - p.x1;
    const dOy = O[1] - p.y1;
    const dOz = O[2] - p.z1;

    const uo = dOx * ax + dOy * ay + dOz * az;
    const uv = V[0] * ax + V[1] * ay + V[2] * az;

    const wx = dOx - uo * ax;
    const wy = dOy - uo * ay;
    const wz = dOz - uo * az;

    const vpx = V[0] - uv * ax;
    const vpy = V[1] - uv * ay;
    const vpz = V[2] - uv * az;

    const dr = (p.r2 - p.r1) / len;
    const r0_eff = p.r1 + uo * dr;
    const r_rate = uv * dr;

    const a = (vpx * vpx + vpy * vpy + vpz * vpz) - r_rate * r_rate;
    const b = 2 * ((wx * vpx + wy * vpy + wz * vpz) - r0_eff * r_rate);
    const c = (wx * wx + wy * wy + wz * wz) - r0_eff * r0_eff;

    let minT = Infinity;

    if (Math.abs(a) > 1e-9) {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const sqrtDisc = Math.sqrt(disc);
        const t1 = (-b - sqrtDisc) / (2 * a);
        const t2 = (-b + sqrtDisc) / (2 * a);
        for (const t of [t1, t2]) {
          if (t > 1e-4 && t < minT) {
            const u = uo + t * uv;
            if (u >= 0 && u <= len) {
              minT = t;
            }
          }
        }
      }
    } else if (Math.abs(b) > 1e-9) {
      const t = -c / b;
      if (t > 1e-4 && t < minT) {
        const u = uo + t * uv;
        if (u >= 0 && u <= len) {
          minT = t;
        }
      }
    }

    // End caps (disks)
    if (Math.abs(uv) > 1e-6) {
      const tCap1 = -uo / uv;
      if (tCap1 > 1e-4 && tCap1 < minT) {
        const cx = wx + tCap1 * vpx;
        const cy = wy + tCap1 * vpy;
        const cz = wz + tCap1 * vpz;
        if (cx * cx + cy * cy + cz * cz <= p.r1 * p.r1 + 1e-6) {
          minT = tCap1;
        }
      }
      const tCap2 = (len - uo) / uv;
      if (tCap2 > 1e-4 && tCap2 < minT) {
        const cx = wx + tCap2 * vpx;
        const cy = wy + tCap2 * vpy;
        const cz = wz + tCap2 * vpz;
        if (cx * cx + cy * cy + cz * cz <= p.r2 * p.r2 + 1e-6) {
          minT = tCap2;
        }
      }
    }

    return minT < Infinity ? minT : null;
  }

  // Ray-human surface intersection test
  function intersectRayHuman(O_world, V_world, humanX, humanZ, humanScale, lineAngle) {
    const rotAngle = lineAngle + Math.PI;
    const cosR = Math.cos(rotAngle);
    const sinR = Math.sin(rotAngle);

    const O_transX = O_world[0] - humanX;
    const O_transY = O_world[1];
    const O_transZ = O_world[2] - humanZ;

    const Ox_rot = O_transX * cosR - O_transZ * sinR;
    const Oy_rot = O_transY;
    const Oz_rot = O_transX * sinR + O_transZ * cosR;

    const Vx_rot = V_world[0] * cosR - V_world[2] * sinR;
    const Vy_rot = V_world[1];
    const Vz_rot = V_world[0] * sinR + V_world[2] * cosR;

    const Ox = Ox_rot / humanScale;
    const Oy = Oy_rot / humanScale;
    const Oz = Oz_rot / humanScale;

    const Vx = Vx_rot / humanScale;
    const Vy = Vy_rot / humanScale;
    const Vz = Vz_rot / humanScale;

    const O_local = [Ox, Oy, Oz];
    const V_local = [Vx, Vy, Vz];

    // Fast AABB bounding box check in human local coordinates
    let tmin = -Infinity, tmax = Infinity;
    for (let dim = 0; dim < 3; dim++) {
      const o = O_local[dim];
      const v = V_local[dim];
      const bmin = dim === 1 ? -0.05 : -0.4;
      const bmax = dim === 1 ? 1.80 : 0.4;
      if (Math.abs(v) < 1e-9) {
        if (o < bmin || o > bmax) return null;
      } else {
        let t1 = (bmin - o) / v;
        let t2 = (bmax - o) / v;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) return null;
      }
    }
    if (tmax < 1e-4) return null;

    let closestHit = null;
    for (const p of humanPrimitives) {
      let t = null;
      if (p.type === 'ellipsoid') {
        t = intersectRayEllipsoid(O_local, V_local, p);
      } else if (p.type === 'segment') {
        t = intersectRaySegment(O_local, V_local, p);
      }
      if (t !== null && t > 1e-4) {
        if (closestHit === null || t < closestHit) {
          closestHit = t;
        }
      }
    }

    return closestHit;
  }

  // Create 3D volumetric humanoid mesh (1.7m tall standing from y = 0 to y = 1.7m)
  function createVolumetricHumanMesh(gl) {
    const positions = [];
    const normals = [];
    const texCoords = [];
    const indices = [];

    function addEllipsoid(cx, cy, cz, rx, ry, rz, latBands = 14, lonBands = 18) {
      const baseIndex = positions.length / 3;
      for (let lat = 0; lat <= latBands; lat++) {
        const theta = (lat * Math.PI) / latBands;
        const sinTheta = Math.sin(theta);
        const cosTheta = Math.cos(theta);

        for (let lon = 0; lon <= lonBands; lon++) {
          const phi = (lon * 2 * Math.PI) / lonBands;
          const sinPhi = Math.sin(phi);
          const cosPhi = Math.cos(phi);

          const nx = cosPhi * sinTheta;
          const ny = cosTheta;
          const nz = sinPhi * sinTheta;

          const x = cx + rx * nx;
          const y = cy + ry * ny;
          const z = cz + rz * nz;

          // Surface normal for ellipsoid
          const unx = nx / rx;
          const uny = ny / ry;
          const unz = nz / rz;
          const nlen = Math.hypot(unx, uny, unz) || 1.0;

          positions.push(x, y, z);
          normals.push(unx / nlen, uny / nlen, unz / nlen);
          texCoords.push(lon / lonBands, lat / latBands);
        }
      }

      const ringCount = lonBands + 1;
      for (let lat = 0; lat < latBands; lat++) {
        for (let lon = 0; lon < lonBands; lon++) {
          const first = baseIndex + lat * ringCount + lon;
          const second = first + ringCount;

          indices.push(first, second, first + 1);
          indices.push(second, second + 1, first + 1);
        }
      }
    }

    function addSegment(x1, y1, z1, x2, y2, z2, r1, r2, segments = 16) {
      const baseIndex = positions.length / 3;
      const dx = x2 - x1, dy = y2 - y1, dz = z2 - z1;
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-5) return;
      const dir = [dx / len, dy / len, dz / len];

      const up = Math.abs(dir[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0];
      const uVec = [
        dir[1] * up[2] - dir[2] * up[1],
        dir[2] * up[0] - dir[0] * up[2],
        dir[0] * up[1] - dir[1] * up[0]
      ];
      const uLen = Math.hypot(uVec[0], uVec[1], uVec[2]);
      uVec[0] /= uLen; uVec[1] /= uLen; uVec[2] /= uLen;

      const vVec = [
        dir[1] * uVec[2] - dir[2] * uVec[1],
        dir[2] * uVec[0] - dir[0] * uVec[2],
        dir[0] * uVec[1] - dir[1] * uVec[0]
      ];

      const dr = r1 - r2;
      const sideAngle = Math.atan2(dr, len);
      const cosSide = Math.cos(sideAngle);
      const sinSide = Math.sin(sideAngle);

      for (let i = 0; i <= 1; i++) {
        const t = i;
        const cx = x1 + t * dx;
        const cy = y1 + t * dy;
        const cz = z1 + t * dz;
        const r = (1 - t) * r1 + t * r2;

        for (let s = 0; s <= segments; s++) {
          const phi = (s / segments) * 2 * Math.PI;
          const cosP = Math.cos(phi);
          const sinP = Math.sin(phi);

          const rxLocal = cosP * uVec[0] + sinP * vVec[0];
          const ryLocal = cosP * uVec[1] + sinP * vVec[1];
          const rzLocal = cosP * uVec[2] + sinP * vVec[2];

          positions.push(
            cx + r * rxLocal,
            cy + r * ryLocal,
            cz + r * rzLocal
          );

          normals.push(
            cosSide * rxLocal + sinSide * dir[0],
            cosSide * ryLocal + sinSide * dir[1],
            cosSide * rzLocal + sinSide * dir[2]
          );

          texCoords.push(s / segments, t);
        }
      }

      const ringCount = segments + 1;
      for (let s = 0; s < segments; s++) {
        const i0 = baseIndex + s;
        const i1 = baseIndex + s + 1;
        const i2 = baseIndex + ringCount + s;
        const i3 = baseIndex + ringCount + s + 1;

        indices.push(i0, i2, i1);
        indices.push(i1, i2, i3);
      }
    }

    for (const prim of humanPrimitives) {
      if (prim.type === 'ellipsoid') {
        addEllipsoid(prim.cx, prim.cy, prim.cz, prim.rx, prim.ry, prim.rz, prim.latBands, prim.lonBands);
      } else if (prim.type === 'segment') {
        addSegment(prim.x1, prim.y1, prim.z1, prim.x2, prim.y2, prim.z2, prim.r1, prim.r2, prim.segments);
      }
    }

    return createMeshBuffers(gl, positions, normals, texCoords, indices);
  }

  function createBox(width, height, depth) {
    const w = width / 2;
    const h = height / 2;
    const d = depth / 2;

    const positions = [
      // Front face (+Z)
      -w, -h,  d,   w, -h,  d,   w,  h,  d,  -w,  h,  d,
      // Back face (-Z)
      -w, -h, -d,  -w,  h, -d,   w,  h, -d,   w, -h, -d,
      // Top face (+Y)
      -w,  h, -d,  -w,  h,  d,   w,  h,  d,   w,  h, -d,
      // Bottom face (-Y)
      -w, -h, -d,   w, -h, -d,   w, -h,  d,  -w, -h,  d,
      // Right face (+X)
       w, -h, -d,   w,  h, -d,   w,  h,  d,   w, -h,  d,
      // Left face (-X)
      -w, -h, -d,  -w, -h,  d,  -w,  h,  d,  -w,  h, -d,
    ];

    const normals = [
      // Front (+Z)
       0,  0,  1,   0,  0,  1,   0,  0,  1,   0,  0,  1,
      // Back (-Z)
       0,  0, -1,   0,  0, -1,   0,  0, -1,   0,  0, -1,
      // Top (+Y)
       0,  1,  0,   0,  1,  0,   0,  1,  0,   0,  1,  0,
      // Bottom (-Y)
       0, -1,  0,   0, -1,  0,   0, -1,  0,   0, -1,  0,
      // Right (+X)
       1,  0,  0,   1,  0,  0,   1,  0,  0,   1,  0,  0,
      // Left (-X)
      -1,  0,  0,  -1,  0,  0,  -1,  0,  0,  -1,  0,  0,
    ];

    const texCoords = [
      // Front face (+Z) - inside circle, correctly oriented readable numbered texture
      0, 1,  1, 1,  1, 0,  0, 0,
      // Back face (-Z) - outside circle, correctly oriented readable numbered texture
      1, 1,  1, 0,  0, 0,  0, 1,
      // Top face (+Y) - plain matte white
      0, 0,  0, 0,  0, 0,  0, 0,
      // Bottom face (-Y) - plain matte white
      0, 0,  0, 0,  0, 0,  0, 0,
      // Right face (+X) - plain matte white
      0, 0,  0, 0,  0, 0,  0, 0,
      // Left face (-X) - plain matte white
      0, 0,  0, 0,  0, 0,  0, 0,
    ];

    const indices = [
       0,  1,  2,      0,  2,  3,    // Front
       4,  5,  6,      4,  6,  7,    // Back
       8,  9, 10,      8, 10, 11,    // Top
      12, 13, 14,     12, 14, 15,    // Bottom
      16, 17, 18,     16, 18, 19,    // Right
      20, 21, 22,     20, 22, 23,    // Left
    ];

    return createMeshBuffers(gl, positions, normals, texCoords, indices);
  }

  function addSphereGeometry(positions, normals, texCoords, indices, cx, cy, cz, radius = 0.05, latBands = 8, lonBands = 10) {
    const baseIndex = positions.length / 3;
    for (let lat = 0; lat <= latBands; lat++) {
      const theta = (lat * Math.PI) / latBands;
      const sinTheta = Math.sin(theta);
      const cosTheta = Math.cos(theta);

      for (let lon = 0; lon <= lonBands; lon++) {
        const phi = (lon * 2 * Math.PI) / lonBands;
        const sinPhi = Math.sin(phi);
        const cosPhi = Math.cos(phi);

        const nx = cosPhi * sinTheta;
        const ny = cosTheta;
        const nz = sinPhi * sinTheta;

        positions.push(cx + radius * nx, cy + radius * ny, cz + radius * nz);
        normals.push(nx, ny, nz);
        texCoords.push(lon / lonBands, lat / latBands);
      }
    }

    const ringCount = lonBands + 1;
    for (let lat = 0; lat < latBands; lat++) {
      for (let lon = 0; lon < lonBands; lon++) {
        const first = baseIndex + lat * ringCount + lon;
        const second = first + ringCount;

        indices.push(first, second, first + 1);
        indices.push(second, second + 1, first + 1);
      }
    }
  }

  function createSpotlightBeams(
    aspectRatio,
    diagonalFovDegrees,
    distance,
    numHorizontal = 48,
    numVertical = 32,
    sensorX = 0.0,
    sensorY = 5.0,
    sensorZ = 5.0,
    pitchAngle = 0.0,
    yawAngle = 0.0,
    vertAngle = 0.0
  ) {
    const diagFovRad = (diagonalFovDegrees * Math.PI) / 180;
    const halfDiagAngle = diagFovRad / 2;
    const halfDiag = distance * Math.tan(halfDiagAngle);

    // Aspect ratio = width / height = 4 / 3
    // halfDiag^2 = halfWidth^2 + halfHeight^2 = (aspectRatio * k)^2 + k^2 = k^2 * (aspectRatio^2 + 1)
    const k = halfDiag / Math.sqrt(aspectRatio * aspectRatio + 1);
    const halfWidth = aspectRatio * k;
    const halfHeight = k;

    const w = halfWidth;
    const h = halfHeight;
    const d = distance;

    const nx = numHorizontal;
    const ny = numVertical;
    const dx = (2 * w) / nx;
    const dy = (2 * h) / ny;

    const sinPitch = Math.sin(pitchAngle);
    const cosPitch = Math.cos(pitchAngle);
    const sinYaw = Math.sin(yawAngle);
    const cosYaw = Math.cos(yawAngle);
    const sinVert = Math.sin(vertAngle);
    const cosVert = Math.cos(vertAngle);

    // Function to calculate ray distance cut off at the grass plane (Y_world = 0),
    // front face of any rectangle, and humans 3D surfaces.
    function getBeamRayHit(x, y) {
      // 1. Ray in sensor base coordinates (normalized unit vector):
      const rayLen0 = Math.hypot(x / d, y / d, 1.0);
      const vx_0 = (x / d) / rayLen0;
      const vy_0 = (y / d) / rayLen0;
      const vz_0 = 1.0 / rayLen0;

      // 2. Vertical angle rotation (around Y axis by vertAngle):
      const vx_v = vx_0 * cosVert + vz_0 * sinVert;
      const vy_v = vy_0;
      const vz_v = -vx_0 * sinVert + vz_0 * cosVert;

      // 3. Sensor angle / pitch rotation (around X axis by pitchAngle):
      const vx_p = vx_v;
      const vy_p = vy_v * cosPitch - vz_v * sinPitch;
      const vz_p = vy_v * sinPitch + vz_v * cosPitch;

      // 4. World ray direction after Yaw rotation (around Y axis by yawAngle):
      const vx_w = vx_p * cosYaw + vz_p * sinYaw;
      const vy_w = vy_p;
      const vz_w = -vx_p * sinYaw + vz_p * cosYaw;

      const O_world = [sensorX, sensorY, sensorZ];
      const V_world = [vx_w, vy_w, vz_w];

      const minT = getRaySceneHit(O_world, V_world, d);

      let isHumanHit = false;
      if (typeof humanLineAngle !== 'undefined') {
        const humans = [
          {
            x: Math.sin(humanLineAngle) * human1Distance,
            z: Math.cos(humanLineAngle) * human1Distance,
            scale: human1Height / 1.7,
          },
          {
            x: Math.sin(humanLineAngle) * human2Distance,
            z: Math.cos(humanLineAngle) * human2Distance,
            scale: human2Height / 1.7,
          },
        ];

        for (const h of humans) {
          const tHuman = intersectRayHuman(O_world, V_world, h.x, h.z, h.scale, humanLineAngle);
          if (tHuman !== null && tHuman > 0 && Math.abs(tHuman - minT) < 1e-3 && minT <= d) {
            isHumanHit = true;
            break;
          }
        }
      }

      return {
        t: minT,
        isHumanHit,
        hitPos: isHumanHit ? [sensorX + minT * vx_w, sensorY + minT * vy_w, sensorZ + minT * vz_w] : null,
      };
    }

    function getBeamDistance(x, y) {
      return getBeamRayHit(x, y).t;
    }

    const bluePositions = [];
    const blueNormals = [];
    const blueTexCoords = [];
    const blueIndices = [];

    const silverPositions = [];
    const silverNormals = [];
    const silverTexCoords = [];
    const silverIndices = [];

    const redDotPositions = [];
    const redDotNormals = [];
    const redDotTexCoords = [];
    const redDotIndices = [];

    let blueVertexCount = 0;
    let silverVertexCount = 0;

    for (let j = 0; j < ny; j++) {
      const y0 = -h + j * dy;
      const y1 = -h + (j + 1) * dy;

      for (let i = 0; i < nx; i++) {
        const x0 = -w + i * dx;
        const x1 = -w + (i + 1) * dx;

        const t_tl = getBeamDistance(x0, y1);
        const t_tr = getBeamDistance(x1, y1);
        const t_br = getBeamDistance(x1, y0);
        const t_bl = getBeamDistance(x0, y0);

        // Check if the center of this beam hits a human surface
        const xc = (x0 + x1) / 2;
        const yc = (y0 + y1) / 2;
        const centerHit = getBeamRayHit(xc, yc);
        if (centerHit.isHumanHit && centerHit.hitPos) {
          // Add 10cm diameter (0.05m radius) sphere at hit point
          addSphereGeometry(
            redDotPositions,
            redDotNormals,
            redDotTexCoords,
            redDotIndices,
            centerHit.hitPos[0],
            centerHit.hitPos[1],
            centerHit.hitPos[2],
            0.05,
            8,
            10
          );
        }

        const len_tl = Math.hypot(x0 / d, y1 / d, 1.0);
        const len_tr = Math.hypot(x1 / d, y1 / d, 1.0);
        const len_br = Math.hypot(x1 / d, y0 / d, 1.0);
        const len_bl = Math.hypot(x0 / d, y0 / d, 1.0);

        // 4 corner vertices at the beam end cap:
        // TL: (x0, y1) at distance t_tl
        // TR: (x1, y1) at distance t_tr
        // BR: (x1, y0) at distance t_br
        // BL: (x0, y0) at distance t_bl
        const tl = [t_tl * (x0 / d) / len_tl, t_tl * (y1 / d) / len_tl, t_tl / len_tl];
        const tr = [t_tr * (x1 / d) / len_tr, t_tr * (y1 / d) / len_tr, t_tr / len_tr];
        const br = [t_br * (x1 / d) / len_br, t_br * (y0 / d) / len_br, t_br / len_br];
        const bl = [t_bl * (x0 / d) / len_bl, t_bl * (y0 / d) / len_bl, t_bl / len_bl];

        // Face normal vectors for this rectangular beam pyramid
        // Top face (Apex, TL, TR): normal in (0, d, -y1)
        const topNormal = [0, d, -y1];
        let len = Math.hypot(...topNormal);
        topNormal[0] /= len; topNormal[1] /= len; topNormal[2] /= len;

        // Bottom face (Apex, BR, BL): normal in (0, -d, y0)
        const botNormal = [0, -d, y0];
        len = Math.hypot(...botNormal);
        botNormal[0] /= len; botNormal[1] /= len; botNormal[2] /= len;

        // Right face (Apex, TR, BR): normal in (d, 0, -x1)
        const rightNormal = [d, 0, -x1];
        len = Math.hypot(...rightNormal);
        rightNormal[0] /= len; rightNormal[1] /= len; rightNormal[2] /= len;

        // Left face (Apex, BL, TL): normal in (-d, 0, x0)
        const leftNormal = [-d, 0, x0];
        len = Math.hypot(...leftNormal);
        leftNormal[0] /= len; leftNormal[1] /= len; leftNormal[2] /= len;

        // Base/end face normal (outward facing from quad BL, BR, TR, TL)
        const v1 = [tr[0] - bl[0], tr[1] - bl[1], tr[2] - bl[2]];
        const v2 = [tl[0] - br[0], tl[1] - br[1], tl[2] - br[2]];
        const baseNormal = [
          v1[1] * v2[2] - v1[2] * v2[1],
          v1[2] * v2[0] - v1[0] * v2[2],
          v1[0] * v2[1] - v1[1] * v2[0]
        ];
        len = Math.hypot(...baseNormal);
        if (len > 1e-6) {
          baseNormal[0] /= len; baseNormal[1] /= len; baseNormal[2] /= len;
        } else {
          baseNormal[0] = 0; baseNormal[1] = 0; baseNormal[2] = 1;
        }

        const isSilver = (i + j) % 2 === 1;
        const positions = isSilver ? silverPositions : bluePositions;
        const normals = isSilver ? silverNormals : blueNormals;
        const texCoords = isSilver ? silverTexCoords : blueTexCoords;
        const indices = isSilver ? silverIndices : blueIndices;
        const base = isSilver ? silverVertexCount : blueVertexCount;

        // Positions (16 vertices per beam)
        positions.push(
          // Top face (Apex, TL, TR)
          0, 0, 0,   tl[0], tl[1], tl[2],   tr[0], tr[1], tr[2],
          // Bottom face (Apex, BR, BL)
          0, 0, 0,   br[0], br[1], br[2],   bl[0], bl[1], bl[2],
          // Right face (Apex, TR, BR)
          0, 0, 0,   tr[0], tr[1], tr[2],   br[0], br[1], br[2],
          // Left face (Apex, BL, TL)
          0, 0, 0,   bl[0], bl[1], bl[2],   tl[0], tl[1], tl[2],
          // Base quad (BL, BR, TR, TL)
          bl[0], bl[1], bl[2],   br[0], br[1], br[2],   tr[0], tr[1], tr[2],   tl[0], tl[1], tl[2]
        );

        // Normals
        normals.push(
          ...topNormal, ...topNormal, ...topNormal,
          ...botNormal, ...botNormal, ...botNormal,
          ...rightNormal, ...rightNormal, ...rightNormal,
          ...leftNormal, ...leftNormal, ...leftNormal,
          ...baseNormal, ...baseNormal, ...baseNormal, ...baseNormal
        );

        // Tex coords
        texCoords.push(
          0.5, 0,  0, 1,  1, 1,
          0.5, 0,  0, 1,  1, 1,
          0.5, 0,  0, 1,  1, 1,
          0.5, 0,  0, 1,  1, 1,
          0, 0,  1, 0,  1, 1,  0, 1
        );

        // Indices
        indices.push(
          // Top
          base + 0, base + 1, base + 2,
          // Bottom
          base + 3, base + 4, base + 5,
          // Right
          base + 6, base + 7, base + 8,
          // Left
          base + 9, base + 10, base + 11,
          // Base quad
          base + 12, base + 13, base + 14,
          base + 12, base + 14, base + 15
        );

        if (isSilver) {
          silverVertexCount += 16;
        } else {
          blueVertexCount += 16;
        }
      }
    }

    const redDotsMesh = redDotPositions.length > 0
      ? createMeshBuffers(gl, redDotPositions, redDotNormals, redDotTexCoords, redDotIndices)
      : null;

    return {
      blueMesh: createMeshBuffers(gl, bluePositions, blueNormals, blueTexCoords, blueIndices),
      silverMesh: createMeshBuffers(gl, silverPositions, silverNormals, silverTexCoords, silverIndices),
      redDotsMesh,
    };
  }

  function createMeshBuffers(gl, positions, normals, texCoords, indices) {
    const positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);

    const normalBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normalBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(normals), gl.STATIC_DRAW);

    const texCoordBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, texCoordBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(texCoords), gl.STATIC_DRAW);

    const indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

    return {
      position: positionBuffer,
      normal: normalBuffer,
      texCoord: texCoordBuffer,
      indices: indexBuffer,
      numElements: indices.length,
    };
  }

  function deleteMeshBuffers(gl, mesh) {
    if (!mesh) return;
    if (mesh.position) gl.deleteBuffer(mesh.position);
    if (mesh.normal) gl.deleteBuffer(mesh.normal);
    if (mesh.texCoord) gl.deleteBuffer(mesh.texCoord);
    if (mesh.indices) gl.deleteBuffer(mesh.indices);
  }

  // Center pole: 4m high, 20cm diameter -> radius = 0.1m (10cm), height = 4.0m
  const poleRadius = 0.1;
  const poleHeight = 4.0;
  const poleMesh = createCylinder(poleRadius, poleHeight, 32);

  // Wooden box around the bottom of the center pole: pie-like cylinder, 40cm height, 1.2m radius around the pole, placed on grass
  const centerBoxRadius = 1.2;
  const centerBoxHeight = 0.4;
  const centerBoxCenterY = centerBoxHeight / 2; // 0.20m (placed on the grass at y = 0)
  const centerBoxMesh = createCylinder(centerBoxRadius, centerBoxHeight, 32);

  // Grass plane: 40m x 40m
  const grassMesh = createPlane(40.0, 20.0);

  // Volumetric Human Model: base height 1.7m standing from y = 0 to y = 1.7m
  const humanMesh = createVolumetricHumanMesh(gl);
  let human1Distance = 5.0; // Distance between human 1 and center pole (allowed: 1.5m to 9.5m, default 5m)
  let human1Height = 1.67; // Height of human 1 (allowed: 1.3m to 2.0m, default 1.67m)
  let human2Distance = 4.0; // Distance between human 2 and center pole (allowed: 1.5m to 9.5m, default 4m)
  let human2Height = 1.70; // Height of human 2 (allowed: 1.3m to 2.0m, default 1.7m)

  // 12 white rectangles: 1.8m x 1.8m (vertical), 20cm (0.2m) thickness, lifted 30cm (0.3m) above grass
  // Grass is at y = 0, so bottom is at y = 0.30m, top at y = 2.10m -> center y = 1.20m
  const rectWidth = 1.8;
  const rectHeight = 1.8;
  const rectDepth = 0.2; // 20cm thickness
  const rectMesh = createBox(rectWidth, rectHeight, rectDepth);
  const frontFaceDistance = 10.0; // Front face is 10m from the pole
  const rectCenterDistance = frontFaceDistance + rectDepth / 2; // 10.1m center distance
  const rectCenterY = 0.30 + rectHeight / 2; // 1.20m
  const numRectangles = 12;

  // Generate numbered textures for each rectangle (1 to 12)
  const rectTextures = [];
  for (let i = 0; i < numRectangles; i++) {
    rectTextures.push(createNumberedTexture(gl, i + 1));
  }

  // Wooden mounting poles for each side of the rectangles (sticking into the grass)
  const mountPoleRadius = 0.07;
  const mountPoleHeight = 2.2; // y = -0.1m (into grass) up to y = 2.10m (top of rectangle)
  const mountPoleCenterY = 1.0;
  const mountPoleMesh = createCylinder(mountPoleRadius, mountPoleHeight, 24);
  const mountPoleOffsetX = rectWidth / 2 + mountPoleRadius;

  // Fictional line between the center pole and the wooden pole of rectangle nr. 2 towards rectangle nr. 3
  const rect2Angle = (1 / numRectangles) * 2 * Math.PI;
  const rect2CenterX = Math.sin(rect2Angle) * rectCenterDistance;
  const rect2CenterZ = Math.cos(rect2Angle) * rectCenterDistance;
  const rect2PoleTowardsRect3X = rect2CenterX + mountPoleOffsetX * Math.cos(rect2Angle);
  const rect2PoleTowardsRect3Z = rect2CenterZ - mountPoleOffsetX * Math.sin(rect2Angle);
  const humanLineAngle = Math.atan2(rect2PoleTowardsRect3X, rect2PoleTowardsRect3Z);

  // Local storage persistence helper functions
  const STORAGE_PREFIX = 'tmf8829_';

  function saveStorageValue(key, val) {
    try {
      localStorage.setItem(STORAGE_PREFIX + key, String(val));
    } catch (e) {
      // Ignore if localStorage is unavailable
    }
  }

  function getStorageValue(key) {
    try {
      const val = localStorage.getItem(STORAGE_PREFIX + key);
      if (val !== null) return val;
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  // TMF8829 Sensor mounted hovering in air, 5m above ground and adjustable distance (0m to 10m) from center pole towards panel 1
  let sensorDistance = 1.5; // Distance of sensor from center pole towards panel 1 (allowed: 0.0m to 10.0m, default 1.5m)
  let sensorPosX = 0.0;
  let sensorPosY = 5.0;
  let sensorPosZ = 0.0;

  const spotlightAspectRatio = 4 / 3;
  const spotlightDiagonalFov = 80; // degrees
  const spotlightNumHorizontal = 48; // 48 horizontal rectangular beams
  const spotlightNumVertical = 32; // 32 vertical rectangular beams
  let spotlightDistance = 10.0; // beam length default 10m
  let spotlightAngleDeg = -90.0; // 0 deg = horizontal, -90 deg = down, -120..+120
  let sensorVerticalAngleDeg = 35.0; // Vertical angle adjustment, -120..+120
  let spotlightRotationDeg = 45.0; // Position angle around center pole, 0..359
  let sensorVerticalRotationDeg = 175.0; // Rotation of sensor around its vertical axis, 0..359
  let spotlightTransparencyPercent = 95;
  let showRedMarkers = true;
  let showBeams = true;

  // Load saved values from local storage (only when page is first loaded)
  const savedBeamLength = getStorageValue('beam-length');
  if (savedBeamLength !== null && !isNaN(parseFloat(savedBeamLength))) {
    spotlightDistance = parseFloat(savedBeamLength);
  }

  const savedBeamTrans = getStorageValue('beam-transparency');
  if (savedBeamTrans !== null && !isNaN(parseFloat(savedBeamTrans))) {
    spotlightTransparencyPercent = parseFloat(savedBeamTrans);
  }

  const savedSensorDist = getStorageValue('sensor-distance');
  if (savedSensorDist !== null && !isNaN(parseFloat(savedSensorDist))) {
    sensorDistance = parseFloat(savedSensorDist);
  }

  const savedSpotAngle = getStorageValue('spot-angle');
  if (savedSpotAngle !== null && !isNaN(parseFloat(savedSpotAngle))) {
    spotlightAngleDeg = parseFloat(savedSpotAngle);
  }

  const savedSensorVertAngle = getStorageValue('sensor-vertical-angle');
  if (savedSensorVertAngle !== null && !isNaN(parseFloat(savedSensorVertAngle))) {
    sensorVerticalAngleDeg = parseFloat(savedSensorVertAngle);
  }

  const savedSpotRot = getStorageValue('spot-rotation');
  if (savedSpotRot !== null && !isNaN(parseFloat(savedSpotRot))) {
    spotlightRotationDeg = parseFloat(savedSpotRot);
  }

  const savedSensorVertRot = getStorageValue('sensor-vertical-rotation');
  if (savedSensorVertRot !== null && !isNaN(parseFloat(savedSensorVertRot))) {
    sensorVerticalRotationDeg = parseFloat(savedSensorVertRot);
  }

  const savedHuman1Dist = getStorageValue('human1-distance');
  if (savedHuman1Dist !== null && !isNaN(parseFloat(savedHuman1Dist))) {
    human1Distance = parseFloat(savedHuman1Dist);
  }

  const savedHuman1Height = getStorageValue('human1-height');
  if (savedHuman1Height !== null && !isNaN(parseFloat(savedHuman1Height))) {
    human1Height = parseFloat(savedHuman1Height);
  }

  const savedHuman2Dist = getStorageValue('human2-distance');
  if (savedHuman2Dist !== null && !isNaN(parseFloat(savedHuman2Dist))) {
    human2Distance = parseFloat(savedHuman2Dist);
  }

  const savedHuman2Height = getStorageValue('human2-height');
  if (savedHuman2Height !== null && !isNaN(parseFloat(savedHuman2Height))) {
    human2Height = parseFloat(savedHuman2Height);
  }

  const savedShowBeams = getStorageValue('show-beams');
  if (savedShowBeams !== null) {
    showBeams = savedShowBeams === 'true';
  }

  const savedShowMarkers = getStorageValue('show-markers');
  if (savedShowMarkers !== null) {
    showRedMarkers = savedShowMarkers === 'true';
  }

  let showSensorData = true;
  const savedShowSensorData = getStorageValue('show-sensor-data');
  if (savedShowSensorData !== null) {
    showSensorData = savedShowSensorData === 'true';
  }

  function updateSensorPosition() {
    const poleRad = (spotlightRotationDeg * Math.PI) / 180;
    sensorPosX = Math.sin(poleRad) * sensorDistance;
    sensorPosY = 5.0;
    sensorPosZ = Math.cos(poleRad) * sensorDistance;
  }

  // Scene ray intersection calculation against all objects
  function getRaySceneHit(O_world, V_world, maxDist = 11.0) {
    let minT = maxDist;
    const sensorX = O_world[0];
    const sensorY = O_world[1];
    const sensorZ = O_world[2];
    const vx_w = V_world[0];
    const vy_w = V_world[1];
    const vz_w = V_world[2];

    // 1. Grass plane cutoff (y_world = 0)
    const denomGround = -vy_w;
    if (denomGround > 1e-6) {
      const tGround = sensorY / denomGround;
      if (tGround > 0 && tGround < minT) {
        minT = tGround;
      }
    }

    // 2. Center Pole: cylinder at (0, 0), radius 0.1m, height 0 to 4.0m
    const tPole = intersectRayVerticalCylinder(O_world, V_world, 0.0, 0.0, poleRadius, 0.0, poleHeight);
    if (tPole !== null && tPole < minT) {
      minT = tPole;
    }

    // 3. Center Wooden Box: cylinder at (0, 0), radius 1.2m, height 0 to 0.40m
    const tCenterBox = intersectRayVerticalCylinder(O_world, V_world, 0.0, 0.0, centerBoxRadius, 0.0, centerBoxHeight);
    if (tCenterBox !== null && tCenterBox < minT) {
      minT = tCenterBox;
    }

    // 4. 12 Rectangles: box 1.8m x 1.8m x 0.2m, lifted 0.30m (y in [0.30, 2.10], center y=1.20)
    const boxMin = [-rectWidth / 2, -rectHeight / 2, -rectDepth / 2];
    const boxMax = [rectWidth / 2, rectHeight / 2, rectDepth / 2];

    for (let k = 0; k < numRectangles; k++) {
      const angle = (k / numRectangles) * 2 * Math.PI;
      const Xk = Math.sin(angle) * rectCenterDistance;
      const Zk = Math.cos(angle) * rectCenterDistance;
      const rotAngle = angle + Math.PI;
      const cosR = Math.cos(rotAngle);
      const sinR = Math.sin(rotAngle);

      const dx = sensorX - Xk;
      const dy = sensorY - rectCenterY;
      const dz = sensorZ - Zk;

      const O_loc = [
        dx * cosR - dz * sinR,
        dy,
        dx * sinR + dz * cosR
      ];
      const V_loc = [
        vx_w * cosR - vz_w * sinR,
        vy_w,
        vx_w * sinR + vz_w * cosR
      ];

      const tRect = intersectRayBox(O_loc, V_loc, boxMin, boxMax);
      if (tRect !== null && tRect < minT) {
        minT = tRect;
      }

      // 5. Wooden mounting poles for each side of rectangle
      for (const sideOffset of [-mountPoleOffsetX, mountPoleOffsetX]) {
        const poleX = Xk + sideOffset * Math.cos(angle);
        const poleZ = Zk - sideOffset * Math.sin(angle);
        const tMountPole = intersectRayVerticalCylinder(
          O_world,
          V_world,
          poleX,
          poleZ,
          mountPoleRadius,
          -0.10,
          2.10
        );
        if (tMountPole !== null && tMountPole < minT) {
          minT = tMountPole;
        }
      }
    }

    // 6. Humans 3D volumetric surfaces
    if (typeof humanLineAngle !== 'undefined') {
      const humans = [
        {
          x: Math.sin(humanLineAngle) * human1Distance,
          z: Math.cos(humanLineAngle) * human1Distance,
          scale: human1Height / 1.7,
        },
        {
          x: Math.sin(humanLineAngle) * human2Distance,
          z: Math.cos(humanLineAngle) * human2Distance,
          scale: human2Height / 1.7,
        },
      ];

      for (const h of humans) {
        const tHuman = intersectRayHuman(O_world, V_world, h.x, h.z, h.scale, humanLineAngle);
        if (tHuman !== null && tHuman > 0 && tHuman < minT) {
          minT = tHuman;
        }
      }
    }

    return minT;
  }

  // Sensor 2D preview image (48 x 32 pixels, grayscale depth map)
  const sensorCanvas = document.getElementById('sensor-canvas');
  let sensorCtx = sensorCanvas ? sensorCanvas.getContext('2d') : null;

  // Initialize ReverseCalculation view and processor
  const ReverseCalcClass = (typeof window !== 'undefined' && window.ReverseCalculation)
    ? window.ReverseCalculation
    : (typeof require === 'function' ? require('./reverseCalculation.js') : null);

  let reverseCalculationInstance = null;
  if (ReverseCalcClass) {
    const savedThreshold = getStorageValue('ground-threshold');
    const initThreshold = (savedThreshold !== null && !isNaN(parseFloat(savedThreshold)))
      ? parseFloat(savedThreshold)
      : 80.0;

    reverseCalculationInstance = new ReverseCalcClass({
      width: spotlightNumHorizontal,
      height: spotlightNumVertical,
      fovDiagDeg: spotlightDiagonalFov,
      thresholdMm: initThreshold,
    });

    reverseCalculationInstance.attachUI({
      canvas: document.getElementById('reverse-calc-canvas'),
      heightVal: document.getElementById('calc-height-val'),
      tiltVal: document.getElementById('calc-tilt-val'),
      rollVal: document.getElementById('calc-roll-val'),
      posVal: document.getElementById('calc-pos-val'),
      statusVal: document.getElementById('reverse-calc-status'),
      statusBadge: document.getElementById('reverse-calc-status'),
      inliersVal: document.getElementById('calc-inliers-val'),
      diffDotsVal: document.getElementById('calc-diff-dots-val'),
      calibrateBtn: document.getElementById('reverse-calc-calibrate-btn'),
      renderGtCheckbox: document.getElementById('reverse-calc-render-gt'),
      thresholdSlider: document.getElementById('reverse-calc-threshold'),
      thresholdValueSpan: document.getElementById('reverse-calc-threshold-val'),
    });
  }

  function setSensorDataVisibility(visible) {
    showSensorData = !!visible;
    saveStorageValue('show-sensor-data', showSensorData);

    const panel = document.getElementById('sensor-data-panel');
    const showBtn = document.getElementById('sensor-data-show-btn');
    const checkbox = document.getElementById('show-sensor-data');

    if (panel) {
      panel.style.display = showSensorData ? 'flex' : 'none';
    }
    if (showBtn) {
      showBtn.style.display = showSensorData ? 'none' : 'flex';
    }
    if (checkbox) {
      checkbox.checked = showSensorData;
    }
    if (document.body) {
      document.body.classList.toggle('sensor-hidden', !showSensorData);
    }
  }

  const sensorPanel = document.getElementById('sensor-data-panel');
  if (sensorPanel) {
    ['mousedown', 'mouseup', 'mousemove', 'pointerdown', 'touchstart', 'touchmove', 'wheel', 'contextmenu'].forEach((evt) => {
      sensorPanel.addEventListener(evt, (e) => e.stopPropagation());
    });
  }

  const sensorCloseBtn = document.getElementById('sensor-data-close-btn');
  if (sensorCloseBtn) {
    sensorCloseBtn.addEventListener('click', () => {
      setSensorDataVisibility(false);
    });
  }

  const sensorShowBtn = document.getElementById('sensor-data-show-btn');
  if (sensorShowBtn) {
    ['mousedown', 'mouseup', 'mousemove', 'pointerdown', 'touchstart', 'touchmove', 'wheel', 'contextmenu'].forEach((evt) => {
      sensorShowBtn.addEventListener(evt, (e) => e.stopPropagation());
    });
    sensorShowBtn.addEventListener('click', () => {
      setSensorDataVisibility(true);
    });
  }

  setSensorDataVisibility(showSensorData);

  if (sensorCanvas) {
    sensorCanvas.addEventListener('mousedown', (e) => e.stopPropagation());
    sensorCanvas.addEventListener('mouseup', (e) => e.stopPropagation());
    sensorCanvas.addEventListener('mousemove', (e) => e.stopPropagation());
    sensorCanvas.addEventListener('pointerdown', (e) => e.stopPropagation());
    sensorCanvas.addEventListener('touchstart', (e) => e.stopPropagation());
    sensorCanvas.addEventListener('touchmove', (e) => e.stopPropagation());
    sensorCanvas.addEventListener('wheel', (e) => e.stopPropagation());
    sensorCanvas.addEventListener('contextmenu', (e) => e.stopPropagation());
  }

  function updateSensorPreview() {
    if (!sensorCtx) return;

    const imgWidth = spotlightNumHorizontal; // 48
    const imgHeight = spotlightNumVertical;  // 32
    const imgData = sensorCtx.createImageData(imgWidth, imgHeight);
    const data = imgData.data;
    const sensorDistancesMm = new Float32Array(imgWidth * imgHeight);

    const diagFovRad = (spotlightDiagonalFov * Math.PI) / 180;
    const halfDiagAngle = diagFovRad / 2;
    const refDist = 10.0;
    const halfDiag = refDist * Math.tan(halfDiagAngle);

    const k = halfDiag / Math.sqrt(spotlightAspectRatio * spotlightAspectRatio + 1);
    const halfWidth = spotlightAspectRatio * k;
    const halfHeight = k;

    const w = halfWidth;
    const h = halfHeight;
    const d = refDist;

    const nx = spotlightNumHorizontal;
    const ny = spotlightNumVertical;
    const dx = (2 * w) / nx;
    const dy = (2 * h) / ny;

    const pitchRad = (-spotlightAngleDeg * Math.PI) / 180;
    const vertAngleRad = (-sensorVerticalAngleDeg * Math.PI) / 180;
    const totalYawDeg = spotlightRotationDeg + sensorVerticalRotationDeg;
    const yawRad = (-totalYawDeg * Math.PI) / 180;

    const sinPitch = Math.sin(pitchRad);
    const cosPitch = Math.cos(pitchRad);
    const sinYaw = Math.sin(yawRad);
    const cosYaw = Math.cos(yawRad);
    const sinVert = Math.sin(vertAngleRad);
    const cosVert = Math.cos(vertAngleRad);

    const O_world = [sensorPosX, sensorPosY, sensorPosZ];

    for (let j = 0; j < ny; j++) {
      const yc = -h + (j + 0.5) * dy;
      const py = ny - 1 - j;

      for (let i = 0; i < nx; i++) {
        const xc = -w + (i + 0.5) * dx;
        const px = i;

        // Normalized unit ray in sensor base coords
        const rayLen0 = Math.hypot(xc / d, yc / d, 1.0);
        const vx_0 = (xc / d) / rayLen0;
        const vy_0 = (yc / d) / rayLen0;
        const vz_0 = 1.0 / rayLen0;

        // Vertical angle rotation
        const vx_v = vx_0 * cosVert + vz_0 * sinVert;
        const vy_v = vy_0;
        const vz_v = -vx_0 * sinVert + vz_0 * cosVert;

        // Pitch rotation
        const vx_p = vx_v;
        const vy_p = vy_v * cosPitch - vz_v * sinPitch;
        const vz_p = vy_v * sinPitch + vz_v * cosPitch;

        // Yaw rotation
        const vx_w = vx_p * cosYaw + vz_p * sinYaw;
        const vy_w = vy_p;
        const vz_w = -vx_p * sinYaw + vz_p * cosYaw;

        const V_world = [vx_w, vy_w, vz_w];

        const hitDist = getRaySceneHit(O_world, V_world, 11.0);
        sensorDistancesMm[py * imgWidth + px] = hitDist * 1000.0;

        // Grayscale color mapping: white for <= 0.05m, black for >= 11.0m
        let val;
        if (hitDist <= 0.05) {
          val = 255;
        } else if (hitDist >= 11.0) {
          val = 0;
        } else {
          val = Math.round(255 * (11.0 - hitDist) / (11.0 - 0.05));
          if (val < 0) val = 0;
          if (val > 255) val = 255;
        }

        const idx = (py * imgWidth + px) * 4;
        data[idx] = val;
        data[idx + 1] = val;
        data[idx + 2] = val;
        data[idx + 3] = 255;
      }
    }

    sensorCtx.putImageData(imgData, 0, 0);

    if (reverseCalculationInstance) {
      reverseCalculationInstance.process(sensorDistancesMm);
    }
  }

  function updateSpotlightBeams() {
    if (spotlightBeams) {
      deleteMeshBuffers(gl, spotlightBeams.blueMesh);
      deleteMeshBuffers(gl, spotlightBeams.silverMesh);
      deleteMeshBuffers(gl, spotlightBeams.redDotsMesh);
    }
    updateSensorPosition();
    const pitchRad = (-spotlightAngleDeg * Math.PI) / 180;
    const vertAngleRad = (-sensorVerticalAngleDeg * Math.PI) / 180;
    const totalYawDeg = spotlightRotationDeg + sensorVerticalRotationDeg;
    const yawRad = (-totalYawDeg * Math.PI) / 180;
    spotlightBeams = createSpotlightBeams(
      spotlightAspectRatio,
      spotlightDiagonalFov,
      spotlightDistance,
      spotlightNumHorizontal,
      spotlightNumVertical,
      sensorPosX,
      sensorPosY,
      sensorPosZ,
      pitchRad,
      yawRad,
      vertAngleRad
    );
    updateSensorPreview();
  }

  updateSensorPosition();
  let spotlightBeams = createSpotlightBeams(
    spotlightAspectRatio,
    spotlightDiagonalFov,
    spotlightDistance,
    spotlightNumHorizontal,
    spotlightNumVertical,
    sensorPosX,
    sensorPosY,
    sensorPosZ,
    (-spotlightAngleDeg * Math.PI) / 180,
    (-(spotlightRotationDeg + sensorVerticalRotationDeg) * Math.PI) / 180,
    (-sensorVerticalAngleDeg * Math.PI) / 180
  );
  updateSensorPreview();
  // Transparent light blue-ish and silver-ish textures for beams
  let spotlightBlueTexture = null;
  let spotlightSilverTexture = null;
  const redDotTexture = createSolidColorTexture(gl, 255, 0, 0, 255);

  function updateSpotlightTextures() {
    if (spotlightBlueTexture) gl.deleteTexture(spotlightBlueTexture);
    if (spotlightSilverTexture) gl.deleteTexture(spotlightSilverTexture);

    const alpha = Math.round(255 * (1 - spotlightTransparencyPercent / 100));
    spotlightBlueTexture = createSolidColorTexture(gl, 135, 206, 250, alpha);
    spotlightSilverTexture = createSolidColorTexture(gl, 192, 192, 192, alpha);
  }

  updateSpotlightTextures();

  // --- Matrix math helpers ---
  function createMat4() {
    return new Float32Array([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1
    ]);
  }

  function mat4Perspective(out, fovy, aspect, near, far) {
    const f = 1.0 / Math.tan(fovy / 2);
    const nf = 1 / (near - far);
    out[0] = f / aspect;
    out[1] = 0;
    out[2] = 0;
    out[3] = 0;
    out[4] = 0;
    out[5] = f;
    out[6] = 0;
    out[7] = 0;
    out[8] = 0;
    out[9] = 0;
    out[10] = (far + near) * nf;
    out[11] = -1;
    out[12] = 0;
    out[13] = 0;
    out[14] = 2 * far * near * nf;
    out[15] = 0;
    return out;
  }

  function mat4LookAt(out, eye, center, up) {
    let z0 = eye[0] - center[0];
    let z1 = eye[1] - center[1];
    let z2 = eye[2] - center[2];
    let len = 1 / Math.hypot(z0, z1, z2);
    z0 *= len; z1 *= len; z2 *= len;

    let x0 = up[1] * z2 - up[2] * z1;
    let x1 = up[2] * z0 - up[0] * z2;
    let x2 = up[0] * z1 - up[1] * z0;
    len = Math.hypot(x0, x1, x2);
    if (!len) {
      x0 = 0; x1 = 0; x2 = 0;
    } else {
      len = 1 / len;
      x0 *= len; x1 *= len; x2 *= len;
    }

    let y0 = z1 * x2 - z2 * x1;
    let y1 = z2 * x0 - z0 * x2;
    let y2 = z0 * x1 - z1 * x0;
    len = Math.hypot(y0, y1, y2);
    if (!len) {
      y0 = 0; y1 = 0; y2 = 0;
    } else {
      len = 1 / len;
      y0 *= len; y1 *= len; y2 *= len;
    }

    out[0] = x0; out[1] = y0; out[2] = z0; out[3] = 0;
    out[4] = x1; out[5] = y1; out[6] = z1; out[7] = 0;
    out[8] = x2; out[9] = y2; out[10] = z2; out[11] = 0;
    out[12] = -(x0 * eye[0] + x1 * eye[1] + x2 * eye[2]);
    out[13] = -(y0 * eye[0] + y1 * eye[1] + y2 * eye[2]);
    out[14] = -(z0 * eye[0] + z1 * eye[1] + z2 * eye[2]);
    out[15] = 1;
    return out;
  }

  function mat4Translate(out, a, v) {
    const x = v[0], y = v[1], z = v[2];
    if (a === out) {
      out[12] = a[0] * x + a[4] * y + a[8] * z + a[12];
      out[13] = a[1] * x + a[5] * y + a[9] * z + a[13];
      out[14] = a[2] * x + a[6] * y + a[10] * z + a[14];
      out[15] = a[3] * x + a[7] * y + a[11] * z + a[15];
    } else {
      out.set(a);
      out[12] = a[0] * x + a[4] * y + a[8] * z + a[12];
      out[13] = a[1] * x + a[5] * y + a[9] * z + a[13];
      out[14] = a[2] * x + a[6] * y + a[10] * z + a[14];
      out[15] = a[3] * x + a[7] * y + a[11] * z + a[15];
    }
    return out;
  }

  function mat4RotateY(out, a, rad) {
    const s = Math.sin(rad);
    const c = Math.cos(rad);
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];

    if (a !== out) {
      out[4] = a[4];
      out[5] = a[5];
      out[6] = a[6];
      out[7] = a[7];
      out[12] = a[12];
      out[13] = a[13];
      out[14] = a[14];
      out[15] = a[15];
    }

    out[0] = a00 * c - a20 * s;
    out[1] = a01 * c - a21 * s;
    out[2] = a02 * c - a22 * s;
    out[3] = a03 * c - a23 * s;
    out[8] = a00 * s + a20 * c;
    out[9] = a01 * s + a21 * c;
    out[10] = a02 * s + a22 * c;
    out[11] = a03 * s + a23 * c;
    return out;
  }

  function mat4RotateX(out, a, rad) {
    const s = Math.sin(rad);
    const c = Math.cos(rad);
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];

    if (a !== out) {
      out[0] = a[0];
      out[1] = a[1];
      out[2] = a[2];
      out[3] = a[3];
      out[12] = a[12];
      out[13] = a[13];
      out[14] = a[14];
      out[15] = a[15];
    }

    out[4] = a10 * c + a20 * s;
    out[5] = a11 * c + a21 * s;
    out[6] = a12 * c + a22 * s;
    out[7] = a13 * c + a23 * s;
    out[8] = a20 * c - a10 * s;
    out[9] = a21 * c - a11 * s;
    out[10] = a22 * c - a12 * s;
    out[11] = a23 * c - a13 * s;
    return out;
  }

  function mat4Scale(out, a, v) {
    const x = v[0], y = v[1], z = v[2];
    out[0] = a[0] * x;
    out[1] = a[1] * x;
    out[2] = a[2] * x;
    out[3] = a[3] * x;
    out[4] = a[4] * y;
    out[5] = a[5] * y;
    out[6] = a[6] * y;
    out[7] = a[7] * y;
    out[8] = a[8] * z;
    out[9] = a[9] * z;
    out[10] = a[10] * z;
    out[11] = a[11] * z;
    if (a !== out) {
      out[12] = a[12];
      out[13] = a[13];
      out[14] = a[14];
      out[15] = a[15];
    }
    return out;
  }

  function mat3NormalFromMat4(out, a) {
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

    const b00 = a00 * a11 - a01 * a10;
    const b01 = a00 * a12 - a02 * a10;
    const b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11;
    const b04 = a01 * a13 - a03 * a11;
    const b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30;
    const b07 = a20 * a32 - a22 * a30;
    const b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31;
    const b10 = a21 * a33 - a23 * a31;
    const b11 = a22 * a33 - a23 * a32;

    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) {
      return null;
    }
    det = 1.0 / det;

    out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
    out[1] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
    out[2] = (a10 * b10 - a11 * b08 + a13 * b06) * det;

    out[3] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    out[4] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    out[5] = (a01 * b08 - a00 * b10 - a03 * b06) * det;

    out[6] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
    out[7] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
    out[8] = (a30 * b04 - a31 * b02 + a33 * b00) * det;

    return out;
  }

  function resizeCanvasToDisplaySize(canvas) {
    const displayWidth  = window.innerWidth;
    const displayHeight = window.innerHeight;

    const needResize = canvas.width !== displayWidth || canvas.height !== displayHeight;

    if (needResize) {
      canvas.width  = displayWidth;
      canvas.height = displayHeight;
    }

    return needResize;
  }

  function drawMesh(mesh, texture, modelMatrix) {
    const normalMatrix = new Float32Array(9);
    mat3NormalFromMat4(normalMatrix, modelMatrix);

    gl.uniformMatrix4fv(programInfo.uniformLocations.modelMatrix, false, modelMatrix);
    gl.uniformMatrix3fv(programInfo.uniformLocations.normalMatrix, false, normalMatrix);

    // Position
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.position);
    gl.vertexAttribPointer(programInfo.attribLocations.vertexPosition, 3, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(programInfo.attribLocations.vertexPosition);

    // Normal
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normal);
    gl.vertexAttribPointer(programInfo.attribLocations.vertexNormal, 3, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(programInfo.attribLocations.vertexNormal);

    // TexCoord
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.texCoord);
    gl.vertexAttribPointer(programInfo.attribLocations.textureCoord, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(programInfo.attribLocations.textureCoord);

    // Texture
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(programInfo.uniformLocations.sampler, 0);

    // Index & Draw
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indices);
    gl.drawElements(gl.TRIANGLES, mesh.numElements, gl.UNSIGNED_SHORT, 0);
  }

  // Camera state
  let azimuth = 0.0;
  let elevation = 0.35;
  let distance = 22.0;
  const target = [0.0, 1.5, 0.0];

  const minDistance = 0.5;
  const maxDistance = 100.0;
  const minElevation = -Math.PI / 2 + 0.01;
  const maxElevation = Math.PI / 2 - 0.01;

  // Manual mouse controls (Look / Orbit, Pan, Zoom)
  canvas.style.cursor = 'grab';
  let isDragging = false;
  let dragMode = null; // 'look' or 'pan'
  let prevMouseX = 0;
  let prevMouseY = 0;

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  canvas.addEventListener('mousedown', (e) => {
    if (e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      dragMode = 'look';
      isDragging = true;
    } else if (e.button === 2 || e.button === 1 || (e.button === 0 && (e.shiftKey || e.ctrlKey || e.metaKey))) {
      dragMode = 'pan';
      isDragging = true;
    }
    if (isDragging) {
      prevMouseX = e.clientX;
      prevMouseY = e.clientY;
      canvas.style.cursor = 'grabbing';
      e.preventDefault();
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging) return;

    const dx = e.clientX - prevMouseX;
    const dy = e.clientY - prevMouseY;
    prevMouseX = e.clientX;
    prevMouseY = e.clientY;

    if (dragMode === 'look') {
      const lookSpeed = 0.005;
      azimuth -= dx * lookSpeed;
      elevation += dy * lookSpeed;
      elevation = Math.max(minElevation, Math.min(maxElevation, elevation));
    } else if (dragMode === 'pan') {
      const fov = (45 * Math.PI) / 180;
      const panFactor = (distance * Math.tan(fov / 2) * 2) / (canvas.clientHeight || window.innerHeight || 1);

      const cosEl = Math.cos(elevation);
      const sinEl = Math.sin(elevation);
      const cosAz = Math.cos(azimuth);
      const sinAz = Math.sin(azimuth);

      const right = [cosAz, 0, -sinAz];
      const cameraUp = [-sinAz * sinEl, cosEl, -cosAz * sinEl];

      target[0] -= right[0] * dx * panFactor - cameraUp[0] * dy * panFactor;
      target[1] -= right[1] * dx * panFactor - cameraUp[1] * dy * panFactor;
      target[2] -= right[2] * dx * panFactor - cameraUp[2] * dy * panFactor;
    }
  });

  window.addEventListener('mouseup', () => {
    if (isDragging) {
      isDragging = false;
      dragMode = null;
      canvas.style.cursor = 'grab';
    }
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const zoomFactor = Math.exp(e.deltaY * 0.001);
    distance *= zoomFactor;
    distance = Math.max(minDistance, Math.min(maxDistance, distance));
  }, { passive: false });

  // Interactive UI controls
  const controlsPanel = document.getElementById('controls-panel');
  if (controlsPanel) {
    controlsPanel.addEventListener('mousedown', (e) => e.stopPropagation());
    controlsPanel.addEventListener('mouseup', (e) => e.stopPropagation());
    controlsPanel.addEventListener('mousemove', (e) => e.stopPropagation());
    controlsPanel.addEventListener('pointerdown', (e) => e.stopPropagation());
    controlsPanel.addEventListener('touchstart', (e) => e.stopPropagation());
    controlsPanel.addEventListener('touchmove', (e) => e.stopPropagation());
    controlsPanel.addEventListener('wheel', (e) => e.stopPropagation());
    controlsPanel.addEventListener('contextmenu', (e) => e.stopPropagation());
  }

  const beamSlider = document.getElementById('beam-length');
  const beamValueSpan = document.getElementById('beam-length-value');
  if (beamSlider) {
    beamSlider.value = spotlightDistance;
    if (beamValueSpan) {
      beamValueSpan.textContent = spotlightDistance.toFixed(1) + ' m';
    }
    beamSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (beamValueSpan) {
        beamValueSpan.textContent = val.toFixed(1) + ' m';
      }
      spotlightDistance = val;
      saveStorageValue('beam-length', val);
      updateSpotlightBeams();
    });
  }

  const angleSlider = document.getElementById('spot-angle');
  const angleValueSpan = document.getElementById('spot-angle-value');
  if (angleSlider) {
    angleSlider.value = spotlightAngleDeg;
    if (angleValueSpan) {
      angleValueSpan.textContent = spotlightAngleDeg.toFixed(0) + '°';
    }
    angleSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (angleValueSpan) {
        angleValueSpan.textContent = val.toFixed(0) + '°';
      }
      spotlightAngleDeg = val;
      saveStorageValue('spot-angle', val);
      updateSpotlightBeams();
    });
  }

  const sensorVerticalAngleSlider = document.getElementById('sensor-vertical-angle') || document.getElementById('spot-vertical-angle');
  const sensorVerticalAngleValueSpan = document.getElementById('sensor-vertical-angle-value') || document.getElementById('spot-vertical-angle-value');
  if (sensorVerticalAngleSlider) {
    sensorVerticalAngleSlider.value = sensorVerticalAngleDeg;
    if (sensorVerticalAngleValueSpan) {
      sensorVerticalAngleValueSpan.textContent = sensorVerticalAngleDeg.toFixed(0) + '°';
    }
    sensorVerticalAngleSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (sensorVerticalAngleValueSpan) {
        sensorVerticalAngleValueSpan.textContent = sensorVerticalAngleDeg.toFixed(0) + '°';
      }
      sensorVerticalAngleDeg = val;
      saveStorageValue('sensor-vertical-angle', val);
      updateSpotlightBeams();
    });
  }

  const spotRotationSlider = document.getElementById('spot-rotation');
  const spotRotationValueSpan = document.getElementById('spot-rotation-value');
  if (spotRotationSlider) {
    spotRotationSlider.value = spotlightRotationDeg;
    if (spotRotationValueSpan) {
      spotRotationValueSpan.textContent = spotlightRotationDeg.toFixed(0) + '°';
    }
    spotRotationSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (spotRotationValueSpan) {
        spotRotationValueSpan.textContent = val.toFixed(0) + '°';
      }
      spotlightRotationDeg = val;
      saveStorageValue('spot-rotation', val);
      updateSpotlightBeams();
    });
  }

  const sensorVerticalRotationSlider = document.getElementById('sensor-vertical-rotation') || document.getElementById('sensor-vertical-axis-rotation') || document.getElementById('sensor-yaw') || document.getElementById('spot-vertical-rotation');
  const sensorVerticalRotationValueSpan = document.getElementById('sensor-vertical-rotation-value') || document.getElementById('sensor-vertical-axis-rotation-value') || document.getElementById('sensor-yaw-value') || document.getElementById('spot-vertical-rotation-value');
  if (sensorVerticalRotationSlider) {
    sensorVerticalRotationSlider.value = sensorVerticalRotationDeg;
    if (sensorVerticalRotationValueSpan) {
      sensorVerticalRotationValueSpan.textContent = sensorVerticalRotationDeg.toFixed(0) + '°';
    }
    sensorVerticalRotationSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (sensorVerticalRotationValueSpan) {
        sensorVerticalRotationValueSpan.textContent = val.toFixed(0) + '°';
      }
      sensorVerticalRotationDeg = val;
      saveStorageValue('sensor-vertical-rotation', val);
      updateSpotlightBeams();
    });
  }

  const transparencySlider = document.getElementById('beam-transparency');
  const transparencyValueSpan = document.getElementById('beam-transparency-value');
  if (transparencySlider) {
    transparencySlider.value = spotlightTransparencyPercent;
    if (transparencyValueSpan) {
      transparencyValueSpan.textContent = spotlightTransparencyPercent.toFixed(0) + '%';
    }
    transparencySlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (transparencyValueSpan) {
        transparencyValueSpan.textContent = val.toFixed(0) + '%';
      }
      spotlightTransparencyPercent = val;
      saveStorageValue('beam-transparency', val);
      updateSpotlightTextures();
    });
  }

  const sensorDistanceSlider = document.getElementById('sensor-distance');
  const sensorDistanceValueSpan = document.getElementById('sensor-distance-value');
  if (sensorDistanceSlider) {
    sensorDistanceSlider.value = sensorDistance;
    if (sensorDistanceValueSpan) {
      sensorDistanceValueSpan.textContent = sensorDistance.toFixed(1) + ' m';
    }
    sensorDistanceSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (sensorDistanceValueSpan) {
        sensorDistanceValueSpan.textContent = val.toFixed(1) + ' m';
      }
      sensorDistance = val;
      saveStorageValue('sensor-distance', val);
      updateSpotlightBeams();
    });
  }

  const human1DistanceSlider = document.getElementById('human1-distance') || document.getElementById('human-distance');
  const human1DistanceValueSpan = document.getElementById('human1-distance-value') || document.getElementById('human-distance-value');
  if (human1DistanceSlider) {
    human1DistanceSlider.value = human1Distance;
    if (human1DistanceValueSpan) {
      human1DistanceValueSpan.textContent = human1Distance.toFixed(1) + ' m';
    }
    human1DistanceSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (human1DistanceValueSpan) {
        human1DistanceValueSpan.textContent = val.toFixed(1) + ' m';
      }
      human1Distance = val;
      saveStorageValue('human1-distance', val);
      updateSpotlightBeams();
    });
  }

  const human1HeightSlider = document.getElementById('human1-height');
  const human1HeightValueSpan = document.getElementById('human1-height-value');
  if (human1HeightSlider) {
    human1HeightSlider.value = human1Height;
    if (human1HeightValueSpan) {
      human1HeightValueSpan.textContent = human1Height.toFixed(2) + ' m';
    }
    human1HeightSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (human1HeightValueSpan) {
        human1HeightValueSpan.textContent = val.toFixed(2) + ' m';
      }
      human1Height = val;
      saveStorageValue('human1-height', val);
      updateSpotlightBeams();
    });
  }

  const human2DistanceSlider = document.getElementById('human2-distance');
  const human2DistanceValueSpan = document.getElementById('human2-distance-value');
  if (human2DistanceSlider) {
    human2DistanceSlider.value = human2Distance;
    if (human2DistanceValueSpan) {
      human2DistanceValueSpan.textContent = human2Distance.toFixed(1) + ' m';
    }
    human2DistanceSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (human2DistanceValueSpan) {
        human2DistanceValueSpan.textContent = val.toFixed(1) + ' m';
      }
      human2Distance = val;
      saveStorageValue('human2-distance', val);
      updateSpotlightBeams();
    });
  }

  const human2HeightSlider = document.getElementById('human2-height');
  const human2HeightValueSpan = document.getElementById('human2-height-value');
  if (human2HeightSlider) {
    human2HeightSlider.value = human2Height;
    if (human2HeightValueSpan) {
      human2HeightValueSpan.textContent = human2Height.toFixed(2) + ' m';
    }
    human2HeightSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (human2HeightValueSpan) {
        human2HeightValueSpan.textContent = val.toFixed(2) + ' m';
      }
      human2Height = val;
      saveStorageValue('human2-height', val);
      updateSpotlightBeams();
    });
  }

  const showSensorDataCheckbox = document.getElementById('show-sensor-data');
  if (showSensorDataCheckbox) {
    showSensorDataCheckbox.checked = showSensorData;
    showSensorDataCheckbox.addEventListener('change', (e) => {
      setSensorDataVisibility(e.target.checked);
    });
  }

  const showBeamsCheckbox = document.getElementById('show-beams');
  if (showBeamsCheckbox) {
    showBeamsCheckbox.checked = showBeams;
    showBeamsCheckbox.addEventListener('change', (e) => {
      showBeams = e.target.checked;
      saveStorageValue('show-beams', showBeams);
    });
  }

  const showMarkersCheckbox = document.getElementById('show-markers');
  if (showMarkersCheckbox) {
    showMarkersCheckbox.checked = showRedMarkers;
    showMarkersCheckbox.addEventListener('change', (e) => {
      showRedMarkers = e.target.checked;
      saveStorageValue('show-markers', showRedMarkers);
    });
  }

  const reverseCalcThresholdSlider = document.getElementById('reverse-calc-threshold');
  if (reverseCalcThresholdSlider) {
    reverseCalcThresholdSlider.addEventListener('input', (e) => {
      saveStorageValue('ground-threshold', parseFloat(e.target.value));
    });
  }

  function render() {
    resizeCanvasToDisplaySize(canvas);
    gl.viewport(0, 0, canvas.width, canvas.height);

    // Sky blue background
    gl.clearColor(0.53, 0.81, 0.92, 1.0);
    gl.clearDepth(1.0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const fieldOfView = (45 * Math.PI) / 180;
    const aspect = canvas.width / (canvas.height || 1);
    const zNear = 0.1;
    const zFar = 100.0;
    const projectionMatrix = createMat4();
    mat4Perspective(projectionMatrix, fieldOfView, aspect, zNear, zFar);

    const cosEl = Math.cos(elevation);
    const sinEl = Math.sin(elevation);
    const cosAz = Math.cos(azimuth);
    const sinAz = Math.sin(azimuth);

    const eye = [
      target[0] + distance * cosEl * sinAz,
      target[1] + distance * sinEl,
      target[2] + distance * cosEl * cosAz,
    ];
    const up = [0.0, 1.0, 0.0];

    const viewMatrix = createMat4();
    mat4LookAt(viewMatrix, eye, target, up);

    gl.useProgram(programInfo.program);
    gl.uniformMatrix4fv(programInfo.uniformLocations.projectionMatrix, false, projectionMatrix);
    gl.uniformMatrix4fv(programInfo.uniformLocations.viewMatrix, false, viewMatrix);

    // 1. Draw Grass Plane at y = 0
    const grassModelMatrix = createMat4();
    drawMesh(grassMesh, grassTexture, grassModelMatrix);

    // 2. Draw Wooden Pole in the middle, standing from y = 0 to y = 4 (center at y = 2.0)
    const poleModelMatrix = createMat4();
    mat4Translate(poleModelMatrix, poleModelMatrix, [0.0, 2.0, 0.0]);
    drawMesh(poleMesh, woodTexture, poleModelMatrix);

    // 2b. Draw Wooden Box (pie-like cylindrical form, 50cm height) around bottom of center pole
    const centerBoxModelMatrix = createMat4();
    mat4Translate(centerBoxModelMatrix, centerBoxModelMatrix, [0.0, centerBoxCenterY, 0.0]);
    drawMesh(centerBoxMesh, woodTexture, centerBoxModelMatrix);

    // 3. Draw 12 white rectangles surrounding the pole, vertical, front face 10m away, lifted 30cm above grass
    for (let i = 0; i < numRectangles; i++) {
      const angle = (i / numRectangles) * 2 * Math.PI;
      const x = Math.sin(angle) * rectCenterDistance;
      const z = Math.cos(angle) * rectCenterDistance;

      const rectModelMatrix = createMat4();
      mat4Translate(rectModelMatrix, rectModelMatrix, [x, rectCenterY, z]);
      mat4RotateY(rectModelMatrix, rectModelMatrix, angle + Math.PI);
      drawMesh(rectMesh, rectTextures[i], rectModelMatrix);

      // Draw wooden mounting poles at each side of the rectangle sticking into the grass
      for (const sideOffset of [-mountPoleOffsetX, mountPoleOffsetX]) {
        const poleModelMatrix = createMat4();
        mat4Translate(poleModelMatrix, poleModelMatrix, [x, mountPoleCenterY, z]);
        mat4RotateY(poleModelMatrix, poleModelMatrix, angle + Math.PI);
        mat4Translate(poleModelMatrix, poleModelMatrix, [sideOffset, 0.0, 0.0]);
        drawMesh(mountPoleMesh, woodTexture, poleModelMatrix);
      }
    }

    // 3b. Draw Humans standing along the line between center pole and the wooden pole of rectangle nr. 2 towards rectangle nr. 3
    // Human 1
    const human1X = Math.sin(humanLineAngle) * human1Distance;
    const human1Z = Math.cos(humanLineAngle) * human1Distance;
    const human1Scale = human1Height / 1.7;
    const human1ModelMatrix = createMat4();
    mat4Translate(human1ModelMatrix, human1ModelMatrix, [human1X, 0.0, human1Z]);
    mat4RotateY(human1ModelMatrix, human1ModelMatrix, humanLineAngle + Math.PI);
    mat4Scale(human1ModelMatrix, human1ModelMatrix, [human1Scale, human1Scale, human1Scale]);
    drawMesh(humanMesh, humanTexture, human1ModelMatrix);

    // Human 2
    const human2X = Math.sin(humanLineAngle) * human2Distance;
    const human2Z = Math.cos(humanLineAngle) * human2Distance;
    const human2Scale = human2Height / 1.7;
    const human2ModelMatrix = createMat4();
    mat4Translate(human2ModelMatrix, human2ModelMatrix, [human2X, 0.0, human2Z]);
    mat4RotateY(human2ModelMatrix, human2ModelMatrix, humanLineAngle + Math.PI);
    mat4Scale(human2ModelMatrix, human2ModelMatrix, [human2Scale, human2Scale, human2Scale]);
    drawMesh(humanMesh, humanTexture, human2ModelMatrix);

    // 3c. Draw red dots at beam hit locations on humans (diameter 10cm)
    if (showRedMarkers && spotlightBeams && spotlightBeams.redDotsMesh && spotlightBeams.redDotsMesh.numElements > 0) {
      const redDotsModelMatrix = createMat4();
      drawMesh(spotlightBeams.redDotsMesh, redDotTexture, redDotsModelMatrix);
    }

    // 4. Draw Spotlight Pyramid hovering in air at (sensorPosX, sensorPosY, sensorPosZ) pointing towards panel 1
    // Rendered with alternating chessboard pattern and transparency (when enabled)
    if (showBeams && spotlightBeams) {
      const totalYawDeg = spotlightRotationDeg + sensorVerticalRotationDeg;
      const spotlightModelMatrix = createMat4();
      mat4Translate(spotlightModelMatrix, spotlightModelMatrix, [sensorPosX, sensorPosY, sensorPosZ]);
      mat4RotateY(spotlightModelMatrix, spotlightModelMatrix, (-totalYawDeg * Math.PI) / 180);
      mat4RotateX(spotlightModelMatrix, spotlightModelMatrix, (-spotlightAngleDeg * Math.PI) / 180);
      mat4RotateY(spotlightModelMatrix, spotlightModelMatrix, (-sensorVerticalAngleDeg * Math.PI) / 180);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      drawMesh(spotlightBeams.blueMesh, spotlightBlueTexture, spotlightModelMatrix);
      drawMesh(spotlightBeams.silverMesh, spotlightSilverTexture, spotlightModelMatrix);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    requestAnimationFrame(render);
  }

  requestAnimationFrame(render);
});
