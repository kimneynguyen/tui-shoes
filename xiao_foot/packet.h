#pragma once
#include <stddef.h>
#include <stdint.h>

// What one shoe sends, 25 times a second. Little endian. 23 bytes.
// A default Bluetooth notify is 20 bytes, so everything the laptop uses to
// name a move is in the first 20. Distance stays at byte 4 and lift time at
// byte 6. Pose, signed sideways push, and flip (0-180) are in there too.
// spinPct, air10, and move sit past byte 19 and are only present once the
// laptop agrees a larger MTU. Must match decodePacket() in sampler/index.html.
//   0 state u8 | 1 spins u8 | 2 flags u8 | 3 push i8
//   4 distMm u16 | 6 liftMs u16
//   8 steps u16 | 10 step10 u8 | 11 pose u8
//  12 pitch i8 | 13 roll i8 | 14 peakG u8 | 15 gyro u8
//  16 yaw8 i8 | 17 flip u8 | 18 event u8 | 19 events u8
//  20 spinPct u8 | 21 air10 u8 | 22 move u8
struct __attribute__((packed)) FootPacket {
  uint8_t  state;     // 0 still, 1 walk, 2 run, 3 spin (this foot only)
  uint8_t  spins;     // goes up by 1 after every full spin (wraps 255 -> 0)
  uint8_t  flags;     // FLAG_* below
  int8_t   push;      // peak sideways push since the last packet, PUSH_PER_G counts per g. + is PUSH_SIGN
  uint16_t distMm;    // VL53L1X distance, millimetres. 0 = no target yet, or the sensor is missing
  uint16_t liftMs;    // how long the foot has been / was last off the floor, milliseconds
  uint16_t steps;     // laser steps: the foot left the floor and came back (not a two-foot jump)
  uint8_t  step10;    // time between the last two laser steps of this foot, 10 ms units (0 = none)
  uint8_t  pose;      // POSE_* in motion.h: flat, tiptoe, heel, side, sky
  int8_t   pitch;     // degrees from flat: + toes up, - toes down
  int8_t   roll;      // degrees rolled sideways from flat (clamped to +/-127)
  uint8_t  peakG;     // biggest total acceleration since the last packet, 1/16 g
  uint8_t  gyro;      // how fast the foot is rotating in any direction, 8 deg/s per unit
  int8_t   yaw8;      // turning speed around the up/down line, YAW_PER_UNIT deg/s per count
  uint8_t  flip;      // degrees the shoe has turned over from flat, 0-180
  uint8_t  event;     // last one-foot event (EVENT_* in motion.h)
  uint8_t  events;    // goes up by 1 on every event (wraps 255 -> 0)
  uint8_t  spinPct;   // how far into a spin right now, 0..100 (dropped by a 20-byte notify)
  uint8_t  air10;     // how long the last gyro weightless time lasted, 10 ms units
  uint8_t  move;      // MOVE_* in motion.h. The page names the move from both shoes.
};

static_assert(sizeof(FootPacket) == 23, "FootPacket must be 23 bytes");
static_assert(offsetof(FootPacket, distMm) == 4, "distMm must be byte 4");
static_assert(offsetof(FootPacket, liftMs) == 6, "liftMs must be byte 6");
static_assert(offsetof(FootPacket, push) == 3, "push must be byte 3");
static_assert(offsetof(FootPacket, pose) == 11, "pose must be inside the first 20 bytes");
static_assert(offsetof(FootPacket, flip) == 17, "flip must be inside the first 20 bytes");
static_assert(offsetof(FootPacket, events) == 19, "events must be inside the first 20 bytes");

#define FLAG_IMU_OK    0x01
#define FLAG_FOOT_DOWN 0x02   // laser says the foot is on the floor right now
#define FLAG_XIAO_OK   0x04
#define FLAG_TOUCHING  0x08   // unused (the pressure sensors are gone); bit kept so the others stay put
#define FLAG_AIRBORNE  0x10   // weightless right now (accelerometer), i.e. in the air
#define FLAG_TOF_OK    0x20   // VL53L1X answered and is ranging
#define FLAG_TOF_UP    0x40   // distance sensor says the foot is off the floor right now
