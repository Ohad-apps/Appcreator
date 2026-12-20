/* moto-lean — 2D rigid-body physics (fixed timestep, decoupled from render).
 *
 * Model: one rigid body (chassis + rider) with mass and pitch inertia, two
 * wheel axles with spring-damper suspension contacting a heightfield
 * terrain, dry friction at the contact patch, and an auto-throttle that holds
 * ~100 km/h. The only control input is "lean" (-1 back / +1 forward), which
 * applies a pitch torque. On the ground that torque shifts load between the
 * wheels (wheelie / stoppie); in the air it rotates the whole bike.
 */

export const PHYSICS_DT = 1 / 120;
export const MAX_SUBSTEPS = 8;

// ---------- constants ----------
const GRAVITY = 26;           // m/s^2
const TARGET_SPEED = 27.78;   // 100 km/h in m/s
const MASS = 115;             // kg (bike + rider)
const INERTIA = 160;          // kg m^2 pitch inertia
const WHEEL_R = 0.35;         // m
const WB_HALF = 0.62;         // half wheelbase, m
const AXLE_Y = -0.32;         // axle local y relative to chassis centre
const MAX_TRAVEL = 0.30;      // max suspension compression, m
const SPRING_K = 130000;      // N/m
const DAMPER_C = 22000;       // N s/m
const GRIP = 4.5;             // slip-damping strength
const MU = 0.9;               // friction coefficient
const DRIVE_FORCE = 1100;     // max N toward target speed
const BRAKE_FORCE = 350;      // max N engine braking
const LEAN_TORQUE_GROUND = 1100; // N m per unit lean input, on ground
const LEAN_TORQUE_AIR = 1550;    // N m per unit lean input, in air

export interface Terrain {
  height(x: number): number;
  slope(x: number): number;
}

export interface Contact {
  grounded: boolean;
  penetration: number;
  fx: number;        // world force x applied at axle
  fy: number;        // world force y applied at axle
  tx: number;        // axle world x
  ty: number;        // axle world y
  nx: number;        // contact normal x
  ny: number;        // contact normal y
  slip: number;      // tangential slip velocity of contact patch
  normalForce: number;
}

export interface Contacts {
  f: Contact;
  r: Contact;
}

export interface Bike {
  x: number; y: number; angle: number;   // chassis state
  vx: number; vy: number; omega: number;  // linear + angular velocity
  wf: number; wr: number;                 // wheel angular velocity (rad/s)
  sf: number; sr: number;                 // suspension compression 0..1 (visual)
  nf: number; nr: number;                 // last normal force (visual / dust)
  grounded: boolean;
  airTime: number;
}

export function createBike(): Bike {
  return {
    x: 0, y: 0, angle: 0,
    vx: 0, vy: 0, omega: 0,
    wf: 0, wr: 0,
    sf: 0, sr: 0,
    nf: 0, nr: 0,
    grounded: false,
    airTime: 0,
  };
}

function axleContact(
  bx: number, by: number, angle: number,
  lx: number, ly: number,
  vx: number, vy: number, omega: number,
  terrain: Terrain,
): Contact {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  // axle world position
  const tx = bx + c * lx - s * ly;
  const ty = by + s * lx + c * ly;
  const h = terrain.height(tx);
  const sl = terrain.slope(tx);
  const pen = WHEEL_R - (ty - h);
  const con: Contact = {
    grounded: false, penetration: Math.max(pen, 0),
    fx: 0, fy: 0, tx, ty, nx: 0, ny: 1, slip: 0, normalForce: 0,
  };
  if (pen <= 0) return con;

  const len = Math.hypot(sl, 1.0);
  const nx = -sl / len;   // surface normal
  const ny = 1.0 / len;
  const tx_ = 1.0 / len;  // tangent x
  const ty_ = sl / len;   // tangent y

  // contact point velocity = v + omega x r, r = axle - centre
  const rx = c * lx - s * ly;
  const ry = s * lx + c * ly;
  const vpx = vx - omega * ry;
  const vpy = vy + omega * rx;

  const approach = vpx * nx + vpy * ny;          // > 0 = moving into ground
  const slip = vpx * tx_ + vpy * ty_;            // tangential patch velocity

  let normalForce = SPRING_K * pen - DAMPER_C * Math.max(approach, 0);
  if (normalForce < 0) normalForce = 0;

  con.grounded = true;
  con.nx = nx; con.ny = ny; con.slip = slip;
  con.normalForce = normalForce;

  // dry friction: drive slip toward zero (rolling), bounded by mu * Fn
  let friction = -GRIP * normalForce * slip;
  const limit = MU * normalForce;
  if (friction > limit) friction = limit;
  if (friction < -limit) friction = -limit;

  // force = normal + friction, applied at axle
  con.fx = nx * normalForce + tx_ * friction;
  con.fy = ny * normalForce + ty_ * friction;
  return con;
}

export function stepPhysics(bike: Bike, input: number, terrain: Terrain, out: Contacts): void {
  const { vx, vy, omega, x, y, angle } = bike;

  const cf = axleContact(x, y, angle, WB_HALF, AXLE_Y, vx, vy, omega, terrain);
  const cr = axleContact(x, y, angle, -WB_HALF, AXLE_Y, vx, vy, omega, terrain);
  out.f = cf; out.r = cr;

  const grounded = cf.grounded || cr.grounded;
  bike.grounded = grounded;

  let fx = 0, fy = 0, torque = 0;

  // contact forces (linear + torque about chassis centre)
  for (const con of [cf, cr]) {
    if (!con.grounded) continue;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const rx = c * (con === cf ? WB_HALF : -WB_HALF) - s * AXLE_Y;
    const ry = s * (con === cf ? WB_HALF : -WB_HALF) + c * AXLE_Y;
    fx += con.fx;
    fy += con.fy;
    torque += rx * con.fy - ry * con.fx;
  }

  // gravity
  fy -= GRAVITY * MASS;

  // auto throttle: hold ~100 km/h ground speed (world X)
  const speedErr = TARGET_SPEED - vx;
  let drive = speedErr * 4200;
  if (drive > DRIVE_FORCE) drive = DRIVE_FORCE;
  if (drive < -BRAKE_FORCE) drive = -BRAKE_FORCE;
  fx += drive;

  // lean torque: +input = nose down (negative pitch)
  const leanTorque = (grounded ? LEAN_TORQUE_GROUND : LEAN_TORQUE_AIR) * (-input);
  torque += leanTorque;

  // semi-implicit Euler integration
  bike.vx = vx + (fx / MASS) * PHYSICS_DT;
  bike.vy = vy + (fy / MASS) * PHYSICS_DT;
  bike.omega = omega + (torque / INERTIA) * PHYSICS_DT;
  bike.x = x + bike.vx * PHYSICS_DT;
  bike.y = y + bike.vy * PHYSICS_DT;
  bike.angle = angle + bike.omega * PHYSICS_DT;

  // wheel spin: rolling constraint when grounded, coasting in the air
  bike.wf = 0.78 * bike.wf + 0.22 * (cf.grounded ? -(cf.slip / WHEEL_R) : bike.wf * 0.994);
  bike.wr = 0.78 * bike.wr + 0.22 * (cr.grounded ? -(cr.slip / WHEEL_R) : bike.wr * 0.994);

  // suspension compression (visual, 0..1)
  bike.sf = Math.min(Math.max(cf.penetration / MAX_TRAVEL, 0), 1);
  bike.sr = Math.min(Math.max(cr.penetration / MAX_TRAVEL, 0), 1);
  bike.nf = cf.normalForce;
  bike.nr = cr.normalForce;

  if (grounded) bike.airTime = 0;
  else bike.airTime += PHYSICS_DT;
}
