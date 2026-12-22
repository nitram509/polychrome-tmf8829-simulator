/**
 * ReverseCalculation.js
 *
 * Reverse-calculates sensor position and orientation above ground
 * using only sensor distance depth data (48x32 resolution, 80° diagonal FOV, distances in mm).
 *
 * Implements:
 * 1. 3D Ray unprojection from pixel coordinates (sensor frame)
 * 2. Ground plane detection using RANSAC with configurable bumpy/grass threshold
 * 3. Least-squares plane refinement (Jacobi eigenvalue decomposition of covariance matrix)
 * 4. Height above ground, tilt, roll, and 3D sensor coordinates determination
 * 5. Interactive 3D preview rendering (ground grid, point cloud, sensor frustum, plumb line)
 */

(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ReverseCalculation = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  class ReverseCalculation {
    /**
     * @param {Object} options
     * @param {number} [options.width=48] - Sensor horizontal resolution
     * @param {number} [options.height=32] - Sensor vertical resolution
     * @param {number} [options.fovDiagDeg=80.0] - Diagonal Field of View in degrees
     * @param {number} [options.thresholdMm=80.0] - Configurable ground surface bump/grass threshold in mm
     * @param {number} [options.ransacIterations=200] - Number of RANSAC iterations
     */
    constructor(options = {}) {
      this.width = options.width || 48;
      this.height = options.height || 32;
      this.fovDiagDeg = options.fovDiagDeg || 80.0;
      this.thresholdMm = typeof options.thresholdMm === 'number' ? options.thresholdMm : 80.0;
      this.ransacIterations = options.ransacIterations || 200;

      // Precompute unit ray directions for each pixel in sensor coordinate frame
      this._precomputeRays();

      // Camera view state for 3D preview
      this.camera = {
        azimuth: 35 * Math.PI / 180,
        elevation: 22 * Math.PI / 180,
        distance: 11.0,
        target: [0, 2.0, 0],
        isDragging: false,
        lastMouseX: 0,
        lastMouseY: 0,
      };

      // Last calculation result cache
      this.lastResult = null;
      this.lastDistancesMm = null;

      // Calibration and GroundTruth state
      this.isCalibrated = false;
      this.groundTruth = null;
      this.groundTruthPoints = null;
      this.groundTruthInlierFlags = null;
      this.activeDiffPoints = [];
      this.lastDiffCount = 0;

      const savedRenderGt = (typeof window !== 'undefined' && window.localStorage)
        ? window.localStorage.getItem('reverse-calc-render-gt')
        : null;
      this.renderGroundTruth = options.renderGroundTruth !== undefined
        ? !!options.renderGroundTruth
        : (savedRenderGt === 'true');

      // Bound UI elements
      this.ui = null;
    }

    /**
     * Precomputes unit direction vectors for all pixels in sensor coordinate frame:
     * - X_s: Right
     * - Y_s: Up
     * - Z_s: Optical forward axis
     */
    _precomputeRays() {
      const nx = this.width;
      const ny = this.height;
      const aspectRatio = nx / ny; // 48 / 32 = 1.5

      const diagFovRad = (this.fovDiagDeg * Math.PI) / 180.0;
      const halfDiagAngle = diagFovRad / 2.0;
      const tanHalfDiag = Math.tan(halfDiagAngle);

      const k = tanHalfDiag / Math.sqrt(aspectRatio * aspectRatio + 1.0);
      const halfWidth = aspectRatio * k;
      const halfHeight = k;

      const dx = (2.0 * halfWidth) / nx;
      const dy = (2.0 * halfHeight) / ny;

      this.rayDirs = new Float32Array(nx * ny * 3);

      for (let py = 0; py < ny; py++) {
        // py = 0 is top of image (+Y), py = ny - 1 is bottom of image (-Y)
        const yc = halfHeight - (py + 0.5) * dy;

        for (let px = 0; px < nx; px++) {
          // px = 0 is left (-X), px = nx - 1 is right (+X)
          const xc = -halfWidth + (px + 0.5) * dx;
          const zc = 1.0;

          const len = Math.hypot(xc, yc, zc);
          const idx = (py * nx + px) * 3;

          this.rayDirs[idx] = xc / len;
          this.rayDirs[idx + 1] = yc / len;
          this.rayDirs[idx + 2] = zc / len;
        }
      }
    }

    /**
     * Set the configurable ground surface threshold in mm
     * @param {number} thresholdMm
     */
    setThreshold(thresholdMm) {
      this.thresholdMm = Math.max(5.0, Math.min(500.0, parseFloat(thresholdMm) || 80.0));
      if (this.lastDistancesMm) {
        this.process(this.lastDistancesMm);
      }
    }

    /**
     * Get current ground threshold in mm
     * @returns {number}
     */
    getThreshold() {
      return this.thresholdMm;
    }

    /**
     * Set whether GroundTruth points should be rendered
     * @param {boolean} enabled
     */
    setRenderGroundTruth(enabled) {
      this.renderGroundTruth = !!enabled;
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          localStorage.setItem('reverse-calc-render-gt', this.renderGroundTruth ? 'true' : 'false');
        } catch (_) {}
      }
      if (this.ui && this.ui.renderGtCheckbox) {
        this.ui.renderGtCheckbox.checked = this.renderGroundTruth;
      }
      if (this.ui && this.ui.canvas) {
        this.render(this.ui.canvas);
      }
    }

    /**
     * Get whether GroundTruth points are currently rendered
     * @returns {boolean}
     */
    getRenderGroundTruth() {
      return this.renderGroundTruth;
    }

    /**
     * Unproject distance array (in mm) into 3D points in sensor coordinates.
     * @param {Float32Array|Array<number>} distancesMm - Array of size width * height (48x32 = 1536)
     * @returns {{ points: Float32Array, validIndices: Array<number> }}
     */
    unproject(distancesMm) {
      const totalPixels = this.width * this.height;
      const points = new Float32Array(totalPixels * 3);
      const validIndices = [];

      for (let i = 0; i < totalPixels; i++) {
        const d = distancesMm[i];
        const idx3 = i * 3;

        // Filter out invalid/empty distances (< 50mm or >= 10950mm / max beam)
        if (d > 50.0 && d < 10950.0) {
          const vx = this.rayDirs[idx3];
          const vy = this.rayDirs[idx3 + 1];
          const vz = this.rayDirs[idx3 + 2];

          points[idx3] = d * vx;
          points[idx3 + 1] = d * vy;
          points[idx3 + 2] = d * vz;
          validIndices.push(i);
        } else {
          points[idx3] = 0;
          points[idx3 + 1] = 0;
          points[idx3 + 2] = 0;
        }
      }

      return { points, validIndices };
    }

    /**
     * Fits the ground plane using RANSAC with the configurable threshold,
     * refined using Jacobi least-squares eigenvalue decomposition.
     *
     * Plane equation in sensor frame: A * X_s + B * Y_s + C * Z_s + D = 0
     * Normalized such that A^2 + B^2 + C^2 = 1, and D > 0 (D is sensor height above ground in mm).
     *
     * @param {Float32Array} points
     * @param {Array<number>} validIndices
     * @param {number} thresholdMm
     */
    fitGroundPlane(points, validIndices, thresholdMm) {
      const numValid = validIndices.length;
      if (numValid < 20) {
        return null;
      }

      let bestInliers = [];
      let bestPlane = null;
      let maxScore = -1;

      const iterations = this.ransacIterations;

      for (let iter = 0; iter < iterations; iter++) {
        // Pick 3 random distinct valid points with spatial separation
        const r1 = validIndices[Math.floor(Math.random() * numValid)];
        const p1x = points[r1 * 3], p1y = points[r1 * 3 + 1], p1z = points[r1 * 3 + 2];

        let r2 = null;
        for (let a = 0; a < 8; a++) {
          const cand = validIndices[Math.floor(Math.random() * numValid)];
          if (cand !== r1) {
            const p2x = points[cand * 3], p2y = points[cand * 3 + 1], p2z = points[cand * 3 + 2];
            if (Math.hypot(p2x - p1x, p2y - p1y, p2z - p1z) > 400.0) {
              r2 = cand;
              break;
            }
          }
        }
        if (r2 === null) continue;

        const p2x = points[r2 * 3], p2y = points[r2 * 3 + 1], p2z = points[r2 * 3 + 2];

        let r3 = null;
        for (let a = 0; a < 8; a++) {
          const cand = validIndices[Math.floor(Math.random() * numValid)];
          if (cand !== r1 && cand !== r2) {
            const p3x = points[cand * 3], p3y = points[cand * 3 + 1], p3z = points[cand * 3 + 2];
            const d13 = Math.hypot(p3x - p1x, p3y - p1y, p3z - p1z);
            const d23 = Math.hypot(p3x - p2x, p3y - p2y, p3z - p2z);
            if (d13 > 400.0 && d23 > 400.0) {
              r3 = cand;
              break;
            }
          }
        }
        if (r3 === null) continue;

        const p3x = points[r3 * 3], p3y = points[r3 * 3 + 1], p3z = points[r3 * 3 + 2];

        // Vector cross product: (P2 - P1) x (P3 - P1)
        const v1x = p2x - p1x, v1y = p2y - p1y, v1z = p2z - p1z;
        const v2x = p3x - p1x, v2y = p3y - p1y, v2z = p3z - p1z;

        let nx = v1y * v2z - v1z * v2y;
        let ny = v1z * v2x - v1x * v2z;
        let nz = v1x * v2y - v1y * v2x;

        const norm = Math.hypot(nx, ny, nz);
        if (norm < 1e-6) continue;

        nx /= norm;
        ny /= norm;
        nz /= norm;

        let d = -(nx * p1x + ny * p1y + nz * p1z);

        // Ensure D is positive (distance from sensor origin (0,0,0) to ground plane)
        if (d < 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
          d = -d;
        }

        // Sensor must be above ground (D > 200mm)
        if (d < 200.0) continue;

        // Count inliers within configurable threshold
        let inliers = [];
        for (let k = 0; k < numValid; k++) {
          const idx = validIndices[k];
          const px = points[idx * 3];
          const py = points[idx * 3 + 1];
          const pz = points[idx * 3 + 2];

          const dist = Math.abs(nx * px + ny * py + nz * pz + d);
          if (dist <= thresholdMm) {
            inliers.push(idx);
          }
        }

        // Ground plane scoring: heavily weight inlier count; among high inlier counts,
        // prefer larger D (the ground is the lowest surface)
        const inlierCount = inliers.length;
        if (inlierCount > 15) {
          const score = inlierCount + (d / 10000.0);
          if (score > maxScore) {
            maxScore = score;
            bestPlane = { A: nx, B: ny, C: nz, D: d };
            bestInliers = inliers;
          }
        }
      }

      if (!bestPlane || bestInliers.length < 15) {
        return null;
      }

      // Least-squares refinement on inliers using 3x3 covariance matrix and Jacobi rotation
      const refined = this._refinePlaneLeastSquares(points, bestInliers);
      if (refined) {
        // Ensure refined normal points in same hemisphere as bestPlane
        const dot = refined.A * bestPlane.A + refined.B * bestPlane.B + refined.C * bestPlane.C;
        if (dot < 0) {
          refined.A = -refined.A;
          refined.B = -refined.B;
          refined.C = -refined.C;
          refined.D = -refined.D;
        }

        // Re-calculate inliers with refined plane
        let refinedInliers = [];
        for (let k = 0; k < numValid; k++) {
          const idx = validIndices[k];
          const px = points[idx * 3];
          const py = points[idx * 3 + 1];
          const pz = points[idx * 3 + 2];

          const dist = Math.abs(refined.A * px + refined.B * py + refined.C * pz + refined.D);
          if (dist <= thresholdMm) {
            refinedInliers.push(idx);
          }
        }

        // Adopt refined plane if it maintains or improves inlier support
        if (refinedInliers.length >= bestInliers.length * 0.95) {
          return {
            plane: refined,
            inliers: refinedInliers,
            totalValid: numValid,
          };
        }
      }

      return {
        plane: bestPlane,
        inliers: bestInliers,
        totalValid: numValid,
      };
    }

    /**
     * Refines plane equation via least squares on inlier points using Jacobi SVD
     */
    _refinePlaneLeastSquares(points, inliers) {
      const M = inliers.length;
      if (M < 3) return null;

      let mx = 0, my = 0, mz = 0;
      for (let i = 0; i < M; i++) {
        const idx = inliers[i] * 3;
        mx += points[idx];
        my += points[idx + 1];
        mz += points[idx + 2];
      }
      mx /= M;
      my /= M;
      mz /= M;

      let sxx = 0, syy = 0, szz = 0, sxy = 0, sxz = 0, syz = 0;
      for (let i = 0; i < M; i++) {
        const idx = inliers[i] * 3;
        const dx = points[idx] - mx;
        const dy = points[idx + 1] - my;
        const dz = points[idx + 2] - mz;

        sxx += dx * dx;
        syy += dy * dy;
        szz += dz * dz;
        sxy += dx * dy;
        sxz += dx * dz;
        syz += dy * dz;
      }

      // 3x3 real symmetric matrix:
      // [sxx, sxy, sxz]
      // [sxy, syy, syz]
      // [sxz, syz, szz]
      const A = [
        [sxx, sxy, sxz],
        [sxy, syy, syz],
        [sxz, syz, szz]
      ];
      const V = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1]
      ];

      // Jacobi eigenvalue method
      for (let sweep = 0; sweep < 25; sweep++) {
        const offDiag = Math.abs(A[0][1]) + Math.abs(A[0][2]) + Math.abs(A[1][2]);
        if (offDiag < 1e-10) break;

        for (let p = 0; p < 2; p++) {
          for (let q = p + 1; q < 3; q++) {
            const apq = A[p][q];
            if (Math.abs(apq) < 1e-14) continue;

            const app = A[p][p];
            const aqq = A[q][q];
            const tau = (aqq - app) / (2.0 * apq);
            let t;
            if (tau >= 0) {
              t = 1.0 / (tau + Math.sqrt(1.0 + tau * tau));
            } else {
              t = -1.0 / (-tau + Math.sqrt(1.0 + tau * tau));
            }
            const c = 1.0 / Math.sqrt(1.0 + t * t);
            const s = t * c;

            // Apply rotation to A
            A[p][p] -= t * apq;
            A[q][q] += t * apq;
            A[p][q] = 0;

            for (let r = 0; r < 3; r++) {
              if (r !== p && r !== q) {
                const arp = A[r][p];
                const arq = A[r][q];
                A[r][p] = c * arp - s * arq;
                A[p][r] = A[r][p];
                A[r][q] = s * arp + c * arq;
                A[q][r] = A[r][q];
              }
            }

            // Accumulate eigenvectors in V
            for (let r = 0; r < 3; r++) {
              const vrp = V[r][p];
              const vrq = V[r][q];
              V[r][p] = c * vrp - s * vrq;
              V[r][q] = s * vrp + c * vrq;
            }
          }
        }
      }

      // Find eigenvector with smallest eigenvalue (diagonal of A)
      let minIdx = 0;
      let minVal = A[0][0];
      if (A[1][1] < minVal) {
        minVal = A[1][1];
        minIdx = 1;
      }
      if (A[2][2] < minVal) {
        minVal = A[2][2];
        minIdx = 2;
      }

      let nx = V[0][minIdx];
      let ny = V[1][minIdx];
      let nz = V[2][minIdx];

      const norm = Math.hypot(nx, ny, nz);
      if (norm < 1e-6) return null;

      nx /= norm;
      ny /= norm;
      nz /= norm;

      let d = -(nx * mx + ny * my + nz * mz);
      if (d < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
        d = -d;
      }

      return { A: nx, B: ny, C: nz, D: d };
    }

    /**
     * Compute rotation matrix aligning normal (A, B, C) with (0, 1, 0)
     */
    _getRotationToGround(A, B, C) {
      // Vector n_s = (A, B, C), target u = (0, 1, 0)
      // v = n_s x u = (-C, 0, A)
      const vx = -C;
      const vy = 0;
      const vz = A;
      const s = Math.hypot(vx, vy, vz); // sin(theta)
      const c = B; // cos(theta) = n_s . u

      if (s < 1e-6) {
        if (c > 0) {
          // Already aligned
          return [1, 0, 0, 0, 1, 0, 0, 0, 1];
        } else {
          // Antiparallel
          return [1, 0, 0, 0, -1, 0, 0, 0, -1];
        }
      }

      const kx = vx / s;
      const ky = vy / s;
      const kz = vz / s;

      const oneMinusC = 1.0 - c;

      return [
        c + kx * kx * oneMinusC,
        kx * ky * oneMinusC - kz * s,
        kx * kz * oneMinusC + ky * s,

        ky * kx * oneMinusC + kz * s,
        c + ky * ky * oneMinusC,
        ky * kz * oneMinusC - kx * s,

        kz * kx * oneMinusC - ky * s,
        kz * ky * oneMinusC + kx * s,
        c + kz * kz * oneMinusC
      ];
    }

    /**
     * Calibrates ReverseCalculation by detecting the ground plane and calculating
     * sensor height, tilt, roll, and 3D pose, and storing the current depth
     * array as GroundTruth baseline for background subtraction.
     *
     * @param {Float32Array|Array<number>} [distancesMm]
     * @returns {Object|null}
     */
    calibrate(distancesMm) {
      const dists = distancesMm || this.lastDistancesMm;
      if (!dists) return null;

      this.lastDistancesMm = dists;
      const { points, validIndices } = this.unproject(dists);
      const fitResult = this.fitGroundPlane(points, validIndices, this.thresholdMm);

      if (!fitResult) {
        this.isCalibrated = false;
        this.groundTruth = null;
        this.groundTruthPoints = null;
        this.groundTruthInlierFlags = null;
        this.activeDiffPoints = [];
        this.lastDiffCount = 0;
        this.lastResult = {
          success: false,
          heightM: null,
          heightMm: null,
          tiltDeg: null,
          rollDeg: null,
          sensorPos: null,
          thresholdMm: this.thresholdMm,
          inlierCount: 0,
          totalValid: validIndices.length,
          points: points,
          validIndices: validIndices,
        };
        this.updateUI();
        return null;
      }

      const { A, B, C, D } = fitResult.plane;

      // 1. Height above ground:
      const heightMm = D;
      const heightM = D / 1000.0;

      // 2. Tilt and Roll angles:
      const tiltDeg = Math.acos(Math.max(-1.0, Math.min(1.0, B))) * (180.0 / Math.PI);
      const rollDeg = Math.atan2(A, -C) * (180.0 / Math.PI);

      // 3. Sensor 3D coordinates in ground-aligned frame:
      const sensorPos = [0.0, heightM, 0.0];

      // Mark inlier status for each pixel
      const totalPixels = this.width * this.height;
      const inlierFlags = new Uint8Array(totalPixels);
      for (let i = 0; i < fitResult.inliers.length; i++) {
        inlierFlags[fitResult.inliers[i]] = 1;
      }

      // Rotation matrix to align detected ground normal with world vertical (0, 1, 0)
      const R = this._getRotationToGround(A, B, C);

      // Capture current sensor depth buffer as GroundTruth
      this.groundTruth = new Float32Array(dists);
      this.isCalibrated = true;
      this.activeDiffPoints = [];
      this.lastDiffCount = 0;

      // Rotate GroundTruth points into ground-aligned frame:
      // P_g = (0, heightM, 0) + R * (P_s / 1000)
      const gtPointsGround = new Float32Array(totalPixels * 3);
      for (let i = 0; i < totalPixels; i++) {
        const idx3 = i * 3;
        const px = points[idx3] / 1000.0;
        const py = points[idx3 + 1] / 1000.0;
        const pz = points[idx3 + 2] / 1000.0;

        if (px !== 0 || py !== 0 || pz !== 0) {
          gtPointsGround[idx3] = R[0] * px + R[1] * py + R[2] * pz;
          gtPointsGround[idx3 + 1] = heightM + (R[3] * px + R[4] * py + R[5] * pz);
          gtPointsGround[idx3 + 2] = R[6] * px + R[7] * py + R[8] * pz;
        }
      }
      this.groundTruthPoints = gtPointsGround;
      this.groundTruthInlierFlags = inlierFlags;

      this.lastResult = {
        success: true,
        heightM: heightM,
        heightMm: heightMm,
        tiltDeg: tiltDeg,
        rollDeg: rollDeg,
        sensorPos: sensorPos,
        plane: { A, B, C, D },
        thresholdMm: this.thresholdMm,
        inlierCount: fitResult.inliers.length,
        totalValid: fitResult.totalValid,
        inlierRatio: fitResult.inliers.length / (fitResult.totalValid || 1),
        inlierFlags: inlierFlags,
        R: R,
      };

      this.updateUI();
      return this.lastResult;
    }

    /**
     * Processes distance array from the sensor preview window.
     * When calibrated, subtracts GroundTruth from new data received
     * so that only moved/differing dots are shown.
     *
     * @param {Float32Array|Array<number>} distancesMm
     * @returns {Object|null}
     */
    process(distancesMm) {
      this.lastDistancesMm = distancesMm;

      if (!this.isCalibrated || !this.groundTruth || !this.lastResult || !this.lastResult.success) {
        if (this.ui && this.ui.canvas) {
          this.render(this.ui.canvas);
        }
        return null;
      }

      // Calibration active: compute difference against GroundTruth
      const totalPixels = this.width * this.height;
      const diffThreshold = Math.max(30.0, this.thresholdMm);
      const activeDiffPoints = [];
      let diffCount = 0;

      const R = this.lastResult.R;
      const heightM = this.lastResult.heightM;
      const rayDirs = this.rayDirs;

      for (let i = 0; i < totalPixels; i++) {
        const dCurr = distancesMm[i];
        const dGt = this.groundTruth[i];

        // Filter invalid / max beam points
        if (dCurr <= 50.0 || dCurr >= 10950.0) continue;

        const diffMm = Math.abs(dCurr - dGt);

        if (diffMm > diffThreshold) {
          const idx3 = i * 3;
          const distM = dCurr / 1000.0;
          const px_s = distM * rayDirs[idx3];
          const py_s = distM * rayDirs[idx3 + 1];
          const pz_s = distM * rayDirs[idx3 + 2];

          const gx = R[0] * px_s + R[1] * py_s + R[2] * pz_s;
          const gy = heightM + (R[3] * px_s + R[4] * py_s + R[5] * pz_s);
          const gz = R[6] * px_s + R[7] * py_s + R[8] * pz_s;

          // Only obstacles above ground (e.g. moved humans) are displayed as dots
          if (gy > 0.05) {
            diffCount++;
            activeDiffPoints.push({ x: gx, y: gy, z: gz, diffMm: diffMm });
          }
        }
      }

      this.lastDiffCount = diffCount;
      this.activeDiffPoints = activeDiffPoints;

      if (this.ui && this.ui.diffDotsVal) {
        this.ui.diffDotsVal.textContent = diffCount.toString();
      }

      if (this.ui && this.ui.canvas) {
        this.render(this.ui.canvas);
      }

      return this.lastResult;
    }

    /**
     * Renders the 3D virtual view onto the provided canvas element
     * @param {HTMLCanvasElement} canvas
     */
    render(canvas) {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Handle dynamic canvas sizing based on CSS container/element size
      if (typeof canvas.getBoundingClientRect === 'function') {
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const dpr = (typeof window !== 'undefined' && window.devicePixelRatio)
            ? Math.min(window.devicePixelRatio, 2)
            : 1;
          const targetW = Math.round(rect.width * dpr);
          const targetH = Math.round(rect.height * dpr);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
        }
      }

      const w = canvas.width;
      const h = canvas.height;

      // Clear background
      ctx.fillStyle = '#070a0e';
      ctx.fillRect(0, 0, w, h);

      const res = this.lastResult;

      // Setup 3D camera projection
      const cam = this.camera;
      const cosEl = Math.cos(cam.elevation);
      const sinEl = Math.sin(cam.elevation);
      const cosAz = Math.cos(cam.azimuth);
      const sinAz = Math.sin(cam.azimuth);

      const target = [cam.target[0], cam.target[1], cam.target[2]];
      const eye = [
        target[0] + cam.distance * cosEl * sinAz,
        target[1] + cam.distance * sinEl,
        target[2] + cam.distance * cosEl * cosAz,
      ];

      // Camera coordinate frame vectors
      let fx = target[0] - eye[0];
      let fy = target[1] - eye[1];
      let fz = target[2] - eye[2];
      const flen = Math.hypot(fx, fy, fz) || 1.0;
      fx /= flen; fy /= flen; fz /= flen;

      // right = f x up_world (0, 1, 0)
      let rx = -fz;
      let ry = 0;
      let rz = fx;
      const rlen = Math.hypot(rx, rz) || 1.0;
      rx /= rlen; rz /= rlen;

      // up = right x forward
      const ux = ry * fz - rz * fy;
      const uy = rz * fx - rx * fz;
      const uz = rx * fy - ry * fx;

      const focal = Math.min(w * 0.9, h * 1.3);

      // 3D to 2D projection function
      const project = (px, py, pz) => {
        const dx = px - eye[0];
        const dy = py - eye[1];
        const dz = pz - eye[2];

        const xc = dx * rx + dy * ry + dz * rz;
        const yc = dx * ux + dy * uy + dz * uz;
        const zc = dx * fx + dy * fy + dz * fz;

        if (zc < 0.2) return null;

        return {
          x: (w / 2) + (xc / zc) * focal,
          y: (h / 2) - (yc / zc) * focal,
          z: zc,
        };
      };

      // 1. Draw ground plane grid (Y = 0)
      const gridSpan = 5.0;
      const gridStep = 1.0;

      // Ground plane semi-transparent surface quad
      const gpCorners = [
        project(-gridSpan, 0, -gridSpan),
        project(gridSpan, 0, -gridSpan),
        project(gridSpan, 0, gridSpan),
        project(-gridSpan, 0, gridSpan),
      ];
      if (gpCorners.every(p => p !== null)) {
        ctx.fillStyle = 'rgba(16, 44, 28, 0.38)';
        ctx.beginPath();
        ctx.moveTo(gpCorners[0].x, gpCorners[0].y);
        ctx.lineTo(gpCorners[1].x, gpCorners[1].y);
        ctx.lineTo(gpCorners[2].x, gpCorners[2].y);
        ctx.lineTo(gpCorners[3].x, gpCorners[3].y);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(74, 222, 128, 0.35)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      // Ground plane grid lines
      for (let gx = -gridSpan; gx <= gridSpan + 1e-4; gx += gridStep) {
        const pA = project(gx, 0, -gridSpan);
        const pB = project(gx, 0, gridSpan);
        if (pA && pB) {
          ctx.strokeStyle = Math.abs(gx) < 1e-4 ? 'rgba(74, 222, 128, 0.45)' : 'rgba(74, 222, 128, 0.16)';
          ctx.lineWidth = Math.abs(gx) < 1e-4 ? 1.4 : 1.0;
          ctx.beginPath();
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
          ctx.stroke();
        }
      }
      for (let gz = -gridSpan; gz <= gridSpan + 1e-4; gz += gridStep) {
        const pA = project(-gridSpan, 0, gz);
        const pB = project(gridSpan, 0, gz);
        if (pA && pB) {
          ctx.strokeStyle = Math.abs(gz) < 1e-4 ? 'rgba(74, 222, 128, 0.45)' : 'rgba(74, 222, 128, 0.16)';
          ctx.lineWidth = Math.abs(gz) < 1e-4 ? 1.4 : 1.0;
          ctx.beginPath();
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
          ctx.stroke();
        }
      }

      // Ground origin marker (0, 0, 0)
      const pOrigin = project(0, 0, 0);
      if (pOrigin) {
        ctx.fillStyle = '#4ade80';
        ctx.beginPath();
        ctx.arc(pOrigin.x, pOrigin.y, 3.0, 0, 2 * Math.PI);
        ctx.fill();

        ctx.strokeStyle = 'rgba(74, 222, 128, 0.6)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(pOrigin.x, pOrigin.y, 6.0, 0, 2 * Math.PI);
        ctx.stroke();
      }

      // Ground plane text label
      const pGroundLabel = project(-gridSpan * 0.7, 0, gridSpan * 0.7);
      if (pGroundLabel) {
        ctx.fillStyle = 'rgba(74, 222, 128, 0.7)';
        ctx.font = '9px monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('Ground Plane (Y = 0)', pGroundLabel.x, pGroundLabel.y);
      }

      // If uncalibrated, draw instruction prompt overlay and return
      if (!this.isCalibrated || !res || !res.success) {
        const boxW = Math.min(230, w * 0.85);
        const boxH = 54;
        const boxX = (w - boxW) / 2;
        const boxY = (h - boxH) / 2;

        ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
        ctx.fillRect(boxX, boxY, boxW, boxH);
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(boxX, boxY, boxW, boxH);

        ctx.fillStyle = '#60a5fa';
        ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Press [Calibration] to calculate', w / 2, boxY + 19);

        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.fillText('Estimates pose & sets GroundTruth', w / 2, boxY + 36);

        // Overlay status badge
        ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
        ctx.fillRect(6, 6, 110, 18);
        ctx.fillStyle = '#f59e0b';
        ctx.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('● Uncalibrated', 10, 15);
        return;
      }

      // 2. Draw plumb line from sensor (0, heightM, 0) down to (0, 0, 0)
      const pSensor = project(0, res.heightM, 0);
      if (pSensor && pOrigin) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(pSensor.x, pSensor.y);
        ctx.lineTo(pOrigin.x, pOrigin.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Height label along plumb line
        const midX = (pSensor.x + pOrigin.x) / 2 + 8;
        const midY = (pSensor.y + pOrigin.y) / 2;
        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`h = ${res.heightM.toFixed(2)}m`, midX, midY);
      }

      // 3. Draw Sensor Frustum lines projecting from the sensor
      const R = res.R;
      if (pSensor && R) {
        const frustumDist = 1.3;
        const aspect = this.width / this.height;
        const tanH = Math.tan((this.fovDiagDeg * Math.PI / 360));
        const k = tanH / Math.sqrt(aspect * aspect + 1);
        const fw = aspect * k * frustumDist;
        const fh = k * frustumDist;
        const fd = frustumDist;

        // 4 corners of frustum in sensor frame
        const cornersSensor = [
          [-fw,  fh, fd],
          [ fw,  fh, fd],
          [ fw, -fh, fd],
          [-fw, -fh, fd],
        ];

        const cornersProj = [];
        for (let i = 0; i < 4; i++) {
          const cs = cornersSensor[i];
          const gx = R[0] * cs[0] + R[1] * cs[1] + R[2] * cs[2];
          const gy = res.heightM + (R[3] * cs[0] + R[4] * cs[1] + R[5] * cs[2]);
          const gz = R[6] * cs[0] + R[7] * cs[1] + R[8] * cs[2];
          cornersProj.push(project(gx, gy, gz));
        }

        // Connect sensor center to frustum corners
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
          if (cornersProj[i]) {
            ctx.moveTo(pSensor.x, pSensor.y);
            ctx.lineTo(cornersProj[i].x, cornersProj[i].y);
          }
        }
        // Connect corners
        for (let i = 0; i < 4; i++) {
          const c1 = cornersProj[i];
          const c2 = cornersProj[(i + 1) % 4];
          if (c1 && c2) {
            ctx.moveTo(c1.x, c1.y);
            ctx.lineTo(c2.x, c2.y);
          }
        }
        ctx.stroke();
      }

      // 4. Draw GroundTruth baseline points if configured
      if (this.isCalibrated && this.renderGroundTruth && this.groundTruthPoints) {
        const pts = this.groundTruthPoints;
        const flags = this.groundTruthInlierFlags;
        const totalPixels = this.width * this.height;

        for (let i = 0; i < totalPixels; i++) {
          const idx3 = i * 3;
          const px = pts[idx3];
          const py = pts[idx3 + 1];
          const pz = pts[idx3 + 2];

          if (px === 0 && py === 0 && pz === 0) continue;

          const p = project(px, py, pz);
          if (!p) continue;

          const isInlier = flags && flags[i] === 1;
          if (isInlier) {
            ctx.fillStyle = 'rgba(74, 222, 128, 0.45)';
            ctx.fillRect(p.x - 1, p.y - 1, 2, 2);
          } else {
            // Obstacle point above ground in GroundTruth
            const heightAboveGround = py;
            if (heightAboveGround > 0.05) {
              ctx.fillStyle = 'rgba(56, 189, 248, 0.70)';
              ctx.beginPath();
              ctx.arc(p.x, p.y, 1.8, 0, 2 * Math.PI);
              ctx.fill();
            } else {
              ctx.fillStyle = 'rgba(148, 163, 184, 0.4)';
              ctx.fillRect(p.x - 0.75, p.y - 0.75, 1.5, 1.5);
            }
          }
        }
      }

      // 5. Draw active difference dots (GroundTruth subtraction result)
      // Only points where depth changed significantly relative to GroundTruth are rendered as dots
      if (this.isCalibrated && this.activeDiffPoints && this.activeDiffPoints.length > 0) {
        for (let i = 0; i < this.activeDiffPoints.length; i++) {
          const pt = this.activeDiffPoints[i];
          const p = project(pt.x, pt.y, pt.z);
          if (!p) continue;

          // Moved or new obstacle above ground (e.g. human)
          ctx.fillStyle = pt.y > 1.2 ? '#f87171' : '#fb923c';
          ctx.beginPath();
          ctx.arc(p.x, p.y, 2.2, 0, 2 * Math.PI);
          ctx.fill();

          ctx.strokeStyle = pt.y > 1.2 ? 'rgba(248, 113, 113, 0.45)' : 'rgba(251, 146, 60, 0.45)';
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 3.8, 0, 2 * Math.PI);
          ctx.stroke();
        }
      }

      // 6. Draw Sensor as a Small Rectangular Box above ground at (0, heightM, 0)
      if (pSensor && R) {
        const bw = 0.44; // width (lateral X_s)
        const bh = 0.30; // height (vertical Y_s)
        const bd = 0.28; // depth (optical Z_s)

        const hw = bw / 2;
        const hh = bh / 2;
        const hd = bd / 2;

        // 8 local vertices in sensor coordinate frame (centered at sensor origin)
        const localBoxVerts = [
          [-hw, -hh, -hd], // 0: back bottom-left
          [ hw, -hh, -hd], // 1: back bottom-right
          [ hw,  hh, -hd], // 2: back top-right
          [-hw,  hh, -hd], // 3: back top-left
          [-hw, -hh,  hd], // 4: front bottom-left (+Z is optical forward)
          [ hw, -hh,  hd], // 5: front bottom-right
          [ hw,  hh,  hd], // 6: front top-right
          [-hw,  hh,  hd], // 7: front top-left
        ];

        // Transform vertices to ground coordinates: P_g = (0, heightM, 0) + R * V_s
        const boxProj = [];
        for (let i = 0; i < 8; i++) {
          const vs = localBoxVerts[i];
          const gx = R[0] * vs[0] + R[1] * vs[1] + R[2] * vs[2];
          const gy = res.heightM + (R[3] * vs[0] + R[4] * vs[1] + R[5] * vs[2]);
          const gz = R[6] * vs[0] + R[7] * vs[1] + R[8] * vs[2];
          boxProj.push(project(gx, gy, gz));
        }

        const boxFaces = [
          { indices: [4, 5, 6, 7], name: 'front', fill: 'rgba(14, 165, 233, 0.95)', stroke: '#38bdf8' },
          { indices: [1, 0, 3, 2], name: 'back',  fill: 'rgba(15, 23, 42, 0.90)',  stroke: '#0284c7' },
          { indices: [3, 2, 6, 7], name: 'top',   fill: 'rgba(2, 132, 199, 0.92)', stroke: '#38bdf8' },
          { indices: [0, 1, 5, 4], name: 'bottom',fill: 'rgba(7, 89, 133, 0.90)', stroke: '#0284c7' },
          { indices: [1, 2, 6, 5], name: 'right', fill: 'rgba(3, 105, 161, 0.92)', stroke: '#0284c7' },
          { indices: [0, 4, 7, 3], name: 'left',  fill: 'rgba(3, 105, 161, 0.92)', stroke: '#0284c7' },
        ];

        // Painter's algorithm: sort faces back-to-front by average camera Z
        boxFaces.forEach(face => {
          let sumZ = 0;
          for (const idx of face.indices) {
            sumZ += boxProj[idx] ? boxProj[idx].z : 0;
          }
          face.avgZ = sumZ / 4;
        });
        boxFaces.sort((a, b) => b.avgZ - a.avgZ);

        // Render sorted 3D box faces
        boxFaces.forEach(face => {
          const p0 = boxProj[face.indices[0]];
          const p1 = boxProj[face.indices[1]];
          const p2 = boxProj[face.indices[2]];
          const p3 = boxProj[face.indices[3]];

          if (p0 && p1 && p2 && p3) {
            ctx.fillStyle = face.fill;
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.lineTo(p3.x, p3.y);
            ctx.closePath();
            ctx.fill();

            ctx.strokeStyle = face.stroke;
            ctx.lineWidth = 1.2;
            ctx.stroke();

            // Aperture/lens detail on front face
            if (face.name === 'front') {
              const fcx = (p0.x + p1.x + p2.x + p3.x) / 4;
              const fcy = (p0.y + p1.y + p2.y + p3.y) / 4;
              const lensR = Math.hypot(p1.x - p0.x, p1.y - p0.y) * 0.22;
              ctx.fillStyle = '#020617';
              ctx.beginPath();
              ctx.arc(fcx, fcy, Math.max(2.0, lensR), 0, 2 * Math.PI);
              ctx.fill();
              ctx.strokeStyle = '#38bdf8';
              ctx.lineWidth = 1.0;
              ctx.stroke();
            }
          }
        });

        // Label above sensor rectangular box
        let topY = Infinity;
        let topX = pSensor.x;
        for (let i = 0; i < 8; i++) {
          if (boxProj[i] && boxProj[i].y < topY) {
            topY = boxProj[i].y;
            topX = boxProj[i].x;
          }
        }
        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('Sensor', topX, topY - 4);
      }

      // 7. Canvas HUD overlay badge
      ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
      ctx.fillRect(6, 6, 140, 18);
      ctx.fillStyle = (this.lastDiffCount > 0) ? '#fb923c' : '#4ade80';
      ctx.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const badgeText = this.isCalibrated
        ? (this.renderGroundTruth ? `● GT Visible | Dots: ${this.lastDiffCount || 0}` : `● GT Subtracted | Dots: ${this.lastDiffCount || 0}`)
        : `● Ground: ±${this.thresholdMm}mm`;
      ctx.fillText(badgeText, 10, 15);
    }

    /**
     * Connects ReverseCalculation with DOM UI elements and event listeners
     * @param {Object} elements
     */
    attachUI(elements) {
      this.ui = elements;

      if (elements.canvas) {
        const canvas = elements.canvas;

        canvas.addEventListener('mousedown', (e) => {
          e.stopPropagation();
          this.camera.isDragging = true;
          this.camera.lastMouseX = e.clientX;
          this.camera.lastMouseY = e.clientY;
        });

        window.addEventListener('mouseup', () => {
          this.camera.isDragging = false;
        });

        canvas.addEventListener('mousemove', (e) => {
          e.stopPropagation();
          if (!this.camera.isDragging) return;

          const dx = e.clientX - this.camera.lastMouseX;
          const dy = e.clientY - this.camera.lastMouseY;
          this.camera.lastMouseX = e.clientX;
          this.camera.lastMouseY = e.clientY;

          this.camera.azimuth += dx * 0.008;
          this.camera.elevation = Math.max(0.05, Math.min(Math.PI / 2 - 0.05, this.camera.elevation - dy * 0.008));

          this.render(canvas);
        });

        canvas.addEventListener('wheel', (e) => {
          e.stopPropagation();
          e.preventDefault();
          this.camera.distance = Math.max(2.0, Math.min(25.0, this.camera.distance + e.deltaY * 0.01));
          this.render(canvas);
        }, { passive: false });

        canvas.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          this.camera.azimuth = 35 * Math.PI / 180;
          this.camera.elevation = 22 * Math.PI / 180;
          this.camera.distance = 11.0;
          this.camera.target = [0, 2.0, 0];
          this.render(canvas);
        });

        canvas.addEventListener('click', (e) => {
          if (!this.isCalibrated && this.lastDistancesMm) {
            this.calibrate(this.lastDistancesMm);
          }
        });
      }

      if (elements.calibrateBtn) {
        elements.calibrateBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.calibrate(this.lastDistancesMm);
        });
      }

      if (elements.renderGtCheckbox) {
        elements.renderGtCheckbox.checked = !!this.renderGroundTruth;
        elements.renderGtCheckbox.addEventListener('change', (e) => {
          this.setRenderGroundTruth(e.target.checked);
        });
      }

      // Connect and handle panel resizing
      const panel = (elements.canvas ? elements.canvas.closest('.reverse-calc-panel') : null) ||
                    (typeof document !== 'undefined' ? document.getElementById('reverse-calc-panel') : null);
      const resizeHandle = typeof document !== 'undefined' ? document.getElementById('reverse-calc-resize-handle') : null;

      if (panel) {
        panel.addEventListener('mousedown', (e) => e.stopPropagation());
        panel.addEventListener('pointerdown', (e) => e.stopPropagation());
        panel.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
        panel.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
      }

      if (resizeHandle && panel && elements.canvas) {
        let isResizing = false;
        let startX = 0;
        let startY = 0;
        let startW = 0;
        let startH = 0;

        resizeHandle.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          isResizing = true;
          startX = e.clientX;
          startY = e.clientY;
          const rect = panel.getBoundingClientRect();
          startW = rect.width;
          startH = rect.height;
          try {
            resizeHandle.setPointerCapture(e.pointerId);
          } catch (_) {}
        });

        resizeHandle.addEventListener('pointermove', (e) => {
          if (!isResizing) return;
          e.preventDefault();
          e.stopPropagation();

          const minW = 190;
          const maxW = Math.max(minW, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 24);
          const minH = 220;
          const maxH = Math.max(minH, (typeof window !== 'undefined' ? window.innerHeight : 800) - 30);

          const newW = Math.max(minW, Math.min(maxW, startW + (e.clientX - startX)));
          const newH = Math.max(minH, Math.min(maxH, startH + (e.clientY - startY)));

          panel.style.width = `${Math.round(newW)}px`;
          panel.style.height = `${Math.round(newH)}px`;

          this.render(elements.canvas);
        });

        const stopResize = (e) => {
          if (!isResizing) return;
          isResizing = false;
          try {
            resizeHandle.releasePointerCapture(e.pointerId);
          } catch (_) {}
          this.render(elements.canvas);
        };

        resizeHandle.addEventListener('pointerup', stopResize);
        resizeHandle.addEventListener('pointercancel', stopResize);
      }

      // Automatically re-render when the panel or canvas changes size
      if (typeof ResizeObserver !== 'undefined' && panel && elements.canvas) {
        const ro = new ResizeObserver(() => {
          this.render(elements.canvas);
        });
        ro.observe(panel);
        if (elements.canvas.parentElement) {
          ro.observe(elements.canvas.parentElement);
        }
      }

      if (typeof window !== 'undefined' && elements.canvas) {
        window.addEventListener('resize', () => {
          this.render(elements.canvas);
        });
      }

      // Attach threshold slider listener if available
      if (elements.thresholdSlider) {
        elements.thresholdSlider.value = this.thresholdMm;
        if (elements.thresholdValueSpan) {
          elements.thresholdValueSpan.textContent = `${Math.round(this.thresholdMm)} mm`;
        }

        elements.thresholdSlider.addEventListener('input', (e) => {
          const val = parseFloat(e.target.value);
          this.setThreshold(val);
          if (typeof window !== 'undefined' && window.localStorage) {
            try {
              localStorage.setItem('ground-threshold', val.toString());
            } catch (_) {}
          }
          if (elements.thresholdValueSpan) {
            elements.thresholdValueSpan.textContent = `${Math.round(val)} mm`;
          }
          if (elements.mainThresholdSlider) {
            elements.mainThresholdSlider.value = val;
          }
          if (elements.mainThresholdValueSpan) {
            elements.mainThresholdValueSpan.textContent = `${Math.round(val)} mm`;
          }
          if (elements.canvas) {
            this.render(elements.canvas);
          }
        });
      }

      if (elements.mainThresholdSlider) {
        elements.mainThresholdSlider.value = this.thresholdMm;
        if (elements.mainThresholdValueSpan) {
          elements.mainThresholdValueSpan.textContent = `${Math.round(this.thresholdMm)} mm`;
        }

        elements.mainThresholdSlider.addEventListener('input', (e) => {
          const val = parseFloat(e.target.value);
          this.setThreshold(val);
          if (elements.mainThresholdValueSpan) {
            elements.mainThresholdValueSpan.textContent = `${Math.round(val)} mm`;
          }
          if (elements.thresholdSlider) {
            elements.thresholdSlider.value = val;
          }
          if (elements.thresholdValueSpan) {
            elements.thresholdValueSpan.textContent = `${Math.round(val)} mm`;
          }
          if (elements.canvas) {
            this.render(elements.canvas);
          }
        });
      }

      this.updateUI();
    }

    /**
     * Updates DOM UI displays with latest calculation results
     */
    updateUI() {
      if (!this.ui) return;

      const res = this.lastResult;
      const {
        heightVal,
        tiltVal,
        rollVal,
        posVal,
        statusVal,
        statusBadge,
        inliersVal,
        diffDotsVal,
        canvas,
      } = this.ui;

      const statusElem = statusBadge || statusVal;

      if (!this.isCalibrated || !res || !res.success) {
        if (heightVal) heightVal.textContent = '--';
        if (tiltVal) tiltVal.textContent = '--';
        if (rollVal) rollVal.textContent = '--';
        if (posVal) posVal.textContent = '--';
        if (statusElem) {
          statusElem.textContent = 'Uncalibrated';
          statusElem.className = 'reverse-calc-status uncalibrated';
        }
        if (inliersVal) inliersVal.textContent = '--';
        if (diffDotsVal) diffDotsVal.textContent = '0';
      } else {
        if (heightVal) {
          heightVal.textContent = `${res.heightM.toFixed(2)} m (${Math.round(res.heightMm)} mm)`;
        }
        if (tiltVal) {
          tiltVal.textContent = `${res.tiltDeg.toFixed(1)}°`;
        }
        if (rollVal) {
          rollVal.textContent = `${res.rollDeg.toFixed(1)}°`;
        }
        if (posVal) {
          posVal.textContent = `(0.00, ${res.heightM.toFixed(2)}, 0.00) m`;
        }
        if (statusElem) {
          statusElem.textContent = 'Calibrated';
          statusElem.className = 'reverse-calc-status calibrated';
        }
        if (inliersVal) {
          const pct = Math.round(res.inlierRatio * 100);
          inliersVal.textContent = `${res.inlierCount} / ${res.totalValid} (${pct}%)`;
        }
        if (diffDotsVal) {
          diffDotsVal.textContent = (this.lastDiffCount || 0).toString();
        }
      }

      if (canvas) {
        this.render(canvas);
      }
    }
  }

  return ReverseCalculation;
}));
