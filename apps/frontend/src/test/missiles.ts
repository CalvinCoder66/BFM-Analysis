import { type Missile, missileSchema } from '../data/missile-schema';

type Overrides = Partial<Omit<Missile, 'aero' | 'guidance'>> & {
  aero?: Partial<Missile['aero']>;
  guidance?: Partial<Missile['guidance']>;
};

/** A fixture missile shaped like the AIM-9M, with any field overridden. */
export function testMissile(overrides: Overrides = {}): Missile {
  const { aero, guidance, ...rest } = overrides;
  return missileSchema.parse({
    id: 'us_aim9m_sidewinder',
    name: 'AIM-9M',
    aliases: [],
    source: 'datamine',
    gamePatch: '2.59.0.65',
    provenance: { datamineRef: '2.59.0.65', commit: '9507196294', validated: false },
    notes: '',
    mass_kg: 84.46,
    caliber_m: 0.127,
    length_m: 2.85,
    motor: [{ start_s: 0, duration_s: 5.3, thrust_N: 10800, massLost_kg: 27.4 }],
    maxSpeed_ms: 2000,
    timeLife_s: 60,
    maxDistance_m: 18000,
    launchTables: [],
    ...rest,
    aero: { cxK: 3.4, wingAreaMult: 1.4, finsAoa_rad: 0.25, finsLatAccel: 37.5, ...aero },
    guidance: {
      seeker: 'ir',
      inertial: false,
      datalink: false,
      straightFlight_s: 0.4,
      workTime_s: 20,
      navigationGain: 4,
      maxG: 30,
      ...guidance,
    },
  });
}
