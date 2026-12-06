#![no_std]

#[cfg(not(test))]
#[panic_handler]
fn panic(_info: &core::panic::PanicInfo) -> ! {
    loop {}
}

#[derive(Copy, Clone)]
struct SplinePoint {
    t: f32,
    u: f32,
    v: f32,
}

// Calibrated 16-point canyon road centerline in normalized [0, 1] UV space.
// Matches assets/route-color.webp (1200x896).
const SPLINE: [SplinePoint; 16] = [
    SplinePoint { t: 0.00, u: 0.378, v: 0.728 },
    SplinePoint { t: 0.08, u: 0.432, v: 0.688 },
    SplinePoint { t: 0.16, u: 0.456, v: 0.635 },
    SplinePoint { t: 0.25, u: 0.415, v: 0.580 },
    SplinePoint { t: 0.34, u: 0.354, v: 0.525 },
    SplinePoint { t: 0.42, u: 0.345, v: 0.460 },
    SplinePoint { t: 0.49, u: 0.405, v: 0.435 },
    SplinePoint { t: 0.56, u: 0.488, v: 0.478 },
    SplinePoint { t: 0.62, u: 0.555, v: 0.532 },
    SplinePoint { t: 0.66, u: 0.628, v: 0.542 },
    SplinePoint { t: 0.71, u: 0.705, v: 0.506 },
    SplinePoint { t: 0.75, u: 0.756, v: 0.462 },
    SplinePoint { t: 0.82, u: 0.865, v: 0.340 },
    SplinePoint { t: 0.86, u: 0.858, v: 0.285 },
    SplinePoint { t: 0.91, u: 0.798, v: 0.228 },
    SplinePoint { t: 1.00, u: 0.642, v: 0.132 },
];

// Shared FFI output buffer: [u, v, angle_deg, in_tunnel, px, py, tilt_rx, tilt_ry]
static mut OUT: [f32; 8] = [0.0; 8];

#[no_mangle]
pub extern "C" fn out_ptr() -> *const f32 {
    core::ptr::addr_of!(OUT) as *const f32
}

#[inline]
fn catmull_rom(p0: f32, p1: f32, p2: f32, p3: f32, s: f32) -> f32 {
    let s2 = s * s;
    let s3 = s2 * s;
    0.5 * (2.0 * p1
        + (-p0 + p2) * s
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * s2
        + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * s3)
}

#[inline]
fn catmull_rom_deriv(p0: f32, p1: f32, p2: f32, p3: f32, s: f32) -> f32 {
    let s2 = s * s;
    0.5 * ((-p0 + p2)
        + 2.0 * (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * s
        + 3.0 * (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * s2)
}

#[inline]
fn atan2_approx(y: f32, x: f32) -> f32 {
    let abs_y = if y < 0.0 { -y } else { y } + 1e-10;
    let angle = if x >= 0.0 {
        let r = (x - abs_y) / (x + abs_y);
        0.1963 * r * r * r - 0.9817 * r + core::f32::consts::FRAC_PI_4
    } else {
        let r = (x + abs_y) / (abs_y - x);
        0.1963 * r * r * r - 0.9817 * r + 3.0 * core::f32::consts::FRAC_PI_4
    };
    if y < 0.0 { -angle } else { angle }
}

/// Evaluates the canyon road spline at `progress` in [0, 1],
/// computes depth-locked screen coordinates, and writes results to `OUT[0..6]`.
#[no_mangle]
pub extern "C" fn eval_truck_frame(
    progress: f32,
    depth: f32,
    ox: f32,
    oy: f32,
    stage_w: f32,
    stage_h: f32,
) {
    let p = progress.clamp(0.0, 1.0);
    let mut idx = 0usize;
    while idx < SPLINE.len() - 2 && p > SPLINE[idx + 1].t {
        idx += 1;
    }

    let p0 = SPLINE[if idx == 0 { 0 } else { idx - 1 }];
    let p1 = SPLINE[idx];
    let p2 = SPLINE[(idx + 1).min(SPLINE.len() - 1)];
    let p3 = SPLINE[(idx + 2).min(SPLINE.len() - 1)];

    let span = (p2.t - p1.t).max(0.0001);
    let s = ((p - p1.t) / span).clamp(0.0, 1.0);

    let u = catmull_rom(p0.u, p1.u, p2.u, p3.u, s);
    let v = catmull_rom(p0.v, p1.v, p2.v, p3.v, s);

    let du = catmull_rom_deriv(p0.u, p1.u, p2.u, p3.u, s);
    let dv = catmull_rom_deriv(p0.v, p1.v, p2.v, p3.v, s);
    let angle_deg = atan2_approx(dv, du) * (180.0 / core::f32::consts::PI);

    // Hide inside Tunnel Sector 4 rock arch (0.735..0.812) so truck drives under the tunnel
    let in_tunnel = if p >= 0.735 && p <= 0.812 { 1.0 } else { 0.0 };

    let px = u * stage_w + ox * depth * stage_w;
    let py = v * stage_h + oy * depth * stage_h;

    unsafe {
        OUT[0] = u;
        OUT[1] = v;
        OUT[2] = angle_deg;
        OUT[3] = in_tunnel;
        OUT[4] = px;
        OUT[5] = py;
    }
}

/// Advances truck progress smoothly at 60fps with loop wraparound (0.96 -> 0.08).
#[no_mangle]
pub extern "C" fn step_truck_progress(
    current: f32,
    target: f32,
    speed_kmh: f32,
    dt: f32,
    paused: i32,
) -> f32 {
    if paused != 0 {
        return current;
    }
    let mut delta = target - current;
    if delta < -0.5 {
        delta += 0.88;
    }
    let cruise_rate = (0.018 / 3.5) * (speed_kmh / 58.0) * dt;
    let blend = (dt * 2.4).min(1.0);
    let mut next = current + delta * blend + cruise_rate * 0.35;
    if next > 0.96 {
        next = 0.08 + (next - 0.96);
    }
    next.clamp(0.0, 1.0)
}

/// Computes 3D perspective card tilt angles (degrees) from normalized pointer [-1, 1].
#[no_mangle]
pub extern "C" fn compute_card_tilt(nx: f32, ny: f32, max_deg: f32) {
    let cx = nx.clamp(-1.0, 1.0);
    let cy = ny.clamp(-1.0, 1.0);
    unsafe {
        OUT[6] = -cy * max_deg;
        OUT[7] = cx * max_deg;
    }
}
