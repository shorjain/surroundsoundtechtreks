// What one phone plays, from the host's mixer. Ported from phone-ranging frontend/surround.js.
// `device` and `mix` are the objects the rooms API returns. No DOM, no audio.

// Where "auto" puts a phone: -1 = hard left, +1 = hard right. A calibrated phone's pan comes from
// its place on the map (device.pan); until then the server alternates phones in join order.
const AUTO_PAN = { left: -1, right: 1, center: 0 };

// Left/right weights: the phone's auto split or the host's override, then balance.
export function mixStereo(device, mix) {
  let left, right;
  switch (device.channel) {
    case 'left': left = 1; right = 0; break;
    case 'right': left = 0; right = 1; break;
    case 'both': left = right = Math.SQRT1_2; break;
    case 'custom': left = device.left; right = device.right; break;
    default: {
      const pan = Math.max(-1, Math.min(1, (device.pan ?? AUTO_PAN[device.auto] ?? 0) * mix.width));
      const angle = ((pan + 1) * Math.PI) / 4; // constant power: centre gets 0.71 of each side
      left = Math.cos(angle);
      right = Math.sin(angle);
    }
  }
  return { left: left * Math.min(1, 1 - mix.balance), right: right * Math.min(1, 1 + mix.balance) };
}

// Overall gain: master x this phone's volume, or 0 if it is muted or another phone is soloed.
export function mixGain(device, devices, mix) {
  const soloing = devices.some((d) => d.solo);
  if (device.muted || (soloing && !device.solo)) return 0;
  return mix.master * device.volume;
}

// "L", "R" or "L + R": what to call a phone's current share.
export function channelLabel(device, mix) {
  const { left, right } = mixStereo(device, mix);
  if (left > 3 * right) return 'L';
  if (right > 3 * left) return 'R';
  return 'L + R';
}
