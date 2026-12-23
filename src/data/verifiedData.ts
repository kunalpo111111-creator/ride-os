import { EvidenceItem, ManeuverType, RoadmapCheckItem, RouteStep } from '../types';

export const DEVICE_SPEC = {
  model: 'TAGG Verve Neo',
  bluetoothName: 'VERVE NEO',
  macAddress: '08:7C:C8:01:2E:A1',
  firmware: '252.33.1.8.0',
  chipset: 'Realtek RTL8762C (reported)',
  displayResolution: '240 × 280 px',
  displaySize: '1.69 in',
  bluetoothVersion: 'BLE 5.0',
  companionApp: 'CoolWear Pro',
  hostPhone: 'Android 15',
  hostComputer: 'Windows laptop',
  serviceUuid: '0000f618-0000-1000-8000-00805f9b34fb',
  notifyCharUuid: '0000b001-0000-1000-8000-00805f9b34fb',
  writeCharUuid: '0000b002-0000-1000-8000-00805f9b34fb',
  missingOtaShort: '0000ffd0-0000-1000-8000-00805f9b34fb',
  missingRealtekDfu: '12a24d2e-fe14-488e-93d2-173c87620000',
};

export const MANEUVER_META: Record<
  ManeuverType,
  { label: string; shortCode: string; defaultInstruction: string }
> = {
  straight: { label: 'Straight', shortCode: '↑', defaultInstruction: 'Continue straight' },
  'slight-left': { label: 'Slight left', shortCode: '↖', defaultInstruction: 'Keep slight left' },
  left: { label: 'Left turn', shortCode: '←', defaultInstruction: 'Turn left' },
  'sharp-left': { label: 'Sharp left', shortCode: '↙', defaultInstruction: 'Sharp left turn' },
  'slight-right': { label: 'Slight right', shortCode: '↗', defaultInstruction: 'Keep slight right' },
  right: { label: 'Right turn', shortCode: '→', defaultInstruction: 'Turn right' },
  'sharp-right': { label: 'Sharp right', shortCode: '↘', defaultInstruction: 'Sharp right turn' },
  'u-turn-left': { label: 'U-turn left', shortCode: '↶', defaultInstruction: 'Make a U-turn' },
  'u-turn-right': { label: 'U-turn right', shortCode: '↷', defaultInstruction: 'U-turn right' },
  roundabout: { label: 'Roundabout', shortCode: '↻', defaultInstruction: 'Take 2nd exit' },
  arrive: { label: 'Destination', shortCode: '◎', defaultInstruction: 'Arrive ahead' },
};

export const DEMO_ROUTE_STEPS: RouteStep[] = [
  {
    maneuver: 'right',
    instruction: 'Turn right',
    distanceMeters: 220,
    roadName: 'FC Road',
    targetSpeedKmh: 42,
  },
  {
    maneuver: 'straight',
    instruction: 'Continue straight',
    distanceMeters: 650,
    roadName: 'JM Road',
    targetSpeedKmh: 54,
  },
  {
    maneuver: 'roundabout',
    instruction: 'Take 2nd exit',
    distanceMeters: 310,
    roadName: 'University Cir',
    targetSpeedKmh: 36,
  },
  {
    maneuver: 'left',
    instruction: 'Turn left',
    distanceMeters: 180,
    roadName: 'Baner Rd',
    targetSpeedKmh: 48,
  },
  {
    maneuver: 'u-turn-left',
    instruction: 'Make a U-turn',
    distanceMeters: 140,
    roadName: 'Highway Service Ln',
    targetSpeedKmh: 28,
  },
  {
    maneuver: 'arrive',
    instruction: 'Destination right',
    distanceMeters: 90,
    roadName: 'Hilltop Overlook',
    targetSpeedKmh: 20,
  },
];

export const VERIFIED_EVIDENCE: EvidenceItem[] = [
  {
    id: 'ev-gatt-f618',
    topic: 'Custom GATT Service F618 & B001/B002',
    category: 'BLE GATT',
    status: 'verified',
    finding:
      'Service 0000f618-0000-1000-8000-00805f9b34fb exposes B001 (NOTIFY) and B002 (WRITE, WRITE WITHOUT RESPONSE). Notifications on B001 emit frames starting with 00 FC.',
    evidence: 'Observed directly via nRF Connect on your VERVE NEO (FW 252.33.1.8.0).',
    sourceLabel: 'User device scan',
    implication:
      'All proprietary control, sync, or notification traffic likely shares this service, or triggers hidden services later. No B002 opcodes are verified yet.',
  },
  {
    id: 'ev-missing-ota',
    topic: 'Absent FFD0 & Realtek DFU UUIDs',
    category: 'BLE GATT',
    status: 'verified',
    finding:
      'Neither 0000ffd0 nor 12a24d2e-fe14-488e-93d2-173c87620000 appeared during normal GATT discovery.',
    evidence: 'Observed directly in nRF Connect service table alongside only Generic Access (1800), Generic Attribute (1801), and F618.',
    sourceLabel: 'User device scan',
    implication:
      'On Realtek BLE wearables, OTA services are commonly hidden until triggered into DFU mode or handled over a custom service. Over-the-air flashing cannot be attempted safely without capturing CoolWear Pro initiating a real update.',
  },
  {
    id: 'ev-f618-ecosystem',
    topic: 'F618 UUID in Other OEM Wearables',
    category: 'Open Source',
    status: 'partial',
    finding:
      'Public open-source project PulseLoop documents a custom cleartext F618 service in K6/TK18 smart rings associated with vendor SDK families used alongside CoolWear/Kewo/LuckRing devices.',
    evidence:
      'Crucial caveat: PulseLoop separately lists B002/B003 under service A00A for the unrelated RWfit protocol. Similarity of UUID numbers (F618 or B002) does not prove identical packet framing on TAGG Verve Neo.',
    sourceLabel: 'PulseLoop / sakshambhutani.xyz',
    sourceUrl: 'https://github.com/saksham2001/PulseLoopiOS',
    implication:
      'Treat third-party K6/RWfit command tables as hypotheses only—never blindly write unverified bytes to B002.',
  },
  {
    id: 'ev-coolwear-features',
    topic: 'CoolWear Pro Notifications & Watch Faces',
    category: 'Companion App',
    status: 'verified',
    finding:
      'CoolWear / CoolWear Pro supports forwarding smartphone app notifications (via Android notification access) and pushing custom photo watch faces to the 1.69" 240 × 280 display.',
    evidence: 'Confirmed by TAGG Verve Neo product documentation, manuals, and companion app listings.',
    sourceLabel: 'TAGG Verve Neo manuals & app docs',
    implication:
      'Notification mirroring is an immediately viable, zero-risk path for sending turn-by-turn text (e.g., "→ 180m FC Rd | 48km/h") from Android 15 to the watch.',
  },
  {
    id: 'ev-rtl8762c-sdk',
    topic: 'Realtek RTL8762C Toolchain & Flashing',
    category: 'RTL8762C Firmware',
    status: 'verified',
    finding:
      'RTL8762C is an ARM Cortex-M4F BLE 5.0 SoC. Official GCC SDK headers exist via RealMCU, alongside community examples (e.g., rtl8762c-gcc-examples) and UART flashing tools (BeeMPTool, rtltool).',
    evidence: 'Flash layout uses separate images: FSBL/Secure Bootloader, ROM Patch, OEM Config/Header, OTA Header, and Application bank.',
    sourceLabel: 'Realtek docs / RealMCU / GitHub',
    sourceUrl: 'https://github.com/cyber-murmel/rtl8762c-gcc-examples',
    implication:
      'Developing software for bare RTL8762C silicon is real and documented, but targeting the Verve Neo PCB requires knowing its exact flash map, display driver IC, pinout, and backup dump first.',
  },
  {
    id: 'ev-rtl8762c-security',
    topic: 'RTL8762C Secure Boot & AES Hardware',
    category: 'RTL8762C Firmware',
    status: 'partial',
    finding:
      'RTL8762C hardware includes AES-128/192/256 encryption engines and supports Secure Boot Loader verification images configured in the OEM header.',
    evidence: 'Documented in Realtek RTL8762C product specification and MP Tool flash documentation.',
    sourceLabel: 'Realtek RTL8762C datasheet & MP docs',
    implication:
      'Whether Secure Boot or flash encryption is enabled on your specific retail firmware (252.33.1.8.0) is unverified. Flashing unsigned binaries without checking would risk permanently bricking the watch.',
  },
  {
    id: 'ev-gadgetbridge',
    topic: 'Gadgetbridge Support for Verve Neo',
    category: 'Open Source',
    status: 'unverified',
    finding:
      'No verified evidence confirms native Gadgetbridge support for TAGG Verve Neo or its specific F618/B001/B002 firmware protocol.',
    evidence: 'Gadgetbridge supports select Realtek-based watches only when contributors have documented the exact protocol.',
    sourceLabel: 'Public Gadgetbridge documentation',
    implication:
      'Do not assume an off-the-shelf open-source app already drives your watch. Confirm your captured packets first.',
  },
  {
    id: 'ev-f618-framing',
    topic: 'Verified F618 Packet Framing & Handles (Unencrypted)',
    category: 'BLE GATT',
    status: 'verified',
    finding:
      'Traffic is unencrypted cleartext on ATT handles 0x0010 (B002 write_cmd), 0x0012 (B001 notify), and 0x0013 (CCCD = 01 00). Header format: [00 FC] [extraChunks] [seq] [type] [cmdId] [00 00] [lenLo lenHi]. Type 0x01 = command/data, 0x03 = query (0x84), 0x04 = ACK. Initial handshake frame uses [00 01] before switching to [00 FC].',
    evidence: 'Directly verified in Samsung capture btsnoop_hci_202612222211.cfa (3,006 HCI records, 836 ATT packets, 0 disconnects).',
    sourceLabel: 'User Samsung M31s HCI capture',
    implication:
      'No encryption layer blocks third-party Android/Web Bluetooth apps from communicating directly over B001/B002.',
  },
  {
    id: 'ev-opcodes-verified',
    topic: 'Observed Command Opcodes (0x09, 0x6E, 0x68, 0x0B, 0x6D, 0x71, 0x84, 0x86)',
    category: 'BLE GATT',
    status: 'verified',
    finding:
      'RX 0x09 carries device info (FW FC 33 01 08 00 = 252.33.1.8.0, MAC A1 2E 01 C8 7C 08 reversed, screen 240×280 = F0 00 18 01). TX 0x68 sends Unix epoch LE + timezone offset LE (58 4D 00 00 = +19800s IST). TX 0x0B (00 FC 00 00 01 0B 00 00 01 00 01 ...) is LIVE-VERIFIED to vibrate the watch immediately via Web Bluetooth without CoolWear Pro. TX 0x6D / 0x71 polled ~15–16× over 3m47s with 0 disconnects. TX 0x84 and 0x86 query watch-face slot/flash capacity (0x0004460D = 280,077 bytes).',
    evidence: 'Capture btsnoop_hci_202612222211.cfa + live Web Bluetooth test from published Verve Neo Lab app (watch vibrated instantly on 0x0B).',
    sourceLabel: 'User HCI capture & live hardware test',
    implication:
      'Direct third-party control over B002 without CoolWear Pro is confirmed working. Sending periodic 0x6D/0x71 keepalives likely prevents idle BLE disconnects.',
  },
  {
    id: 'ev-watchface-83',
    topic: 'Direct 240×280 RGB565 Watch-Face Upload (0x83)',
    category: 'BLE GATT',
    status: 'verified',
    finding:
      'CoolWear Pro uploads a full 134,410-byte image (10-byte header [00 00 00 D0 2F 02 F0 00 18 01] + 134,400 bytes big-endian BGR565 pixels for 240×280) directly over B002 (0x0010) using cmd 0x83. Each block carries 10,000 image bytes (14 unique offsets 0..130,000; final block 4,410 bytes) with a 9-byte sub-header [02 0A 0D 02 00 + offset u32 LE]. Sub-frames are 20 bytes packed into 240-byte BLE writes. LIVE-VERIFIED on hardware: watch ACKed 14/14 blocks in ~11.5s, echoed D0 2F 02 in 0x84, and rendered the custom HUD cleanly. Photo verification proved R/B channels are swapped (BGR565 BE) and built-in clock sits at ~y=48..96px.',
    evidence: 'Samsung M31s capture btsnoop_hci_202612222211.cfa + live BLE log + real watch photo (amber #FBBF24 rendered cyan in RGB565, confirming BGR565).',
    sourceLabel: 'User HCI capture, live log & watch photo',
    implication:
      'Confirmed working end-to-end without firmware changes. Encode as BGR565 BE and leave y=0..98px blank for the built-in clock (side-by-side arrow + distance underneath).',
  },
  {
    id: 'ev-notification-opcode',
    topic: 'Instant Text Notification Push (0x6B) — Live Photo Verified',
    category: 'BLE GATT',
    status: 'verified',
    finding:
      'TX 0x6B pushes instant alerts over B002 with zero flash wear: [ts u32 LE] [appId u8] [0x02] [0x01 titleLen titleUTF8] [0x02 bodyLen bodyUTF8]. Live watch photos confirmed: Unicode arrows (→) render cleanly; appId 0x01 triggers the full-screen incoming Call alert (green phone icon, title only); appId 0x06 triggers a standard message card with one clean gentle buzz, full body text, and 1/5 history. TX 0x0B triggers a continuous Find-My-Watch alarm until the physical button is pressed (unsafe for auto turn pulses).',
    evidence: 'Decoded from btsnoop_hci_202612231304.cfa and confirmed live via Web Bluetooth + real watch photos.',
    sourceLabel: 'User HCI capture & live watch photos',
    implication:
      'Use 0x6B (appId 0x06, Unicode arrows) for instant countdown updates + one clean buzz, paired with pre-loaded 0x83 arrow watch faces for large glanceable visuals at riding speed.',
  },
  {
    id: 'ev-pcb-display-ic',
    topic: 'Internal PCB, Display IC & Debug Pads',
    category: 'Hardware',
    status: 'unverified',
    finding:
      'The exact display controller IC, touch controller IC, flash chip part number, and whether UART/SWD test pads are exposed on the TAGG Verve Neo PCB have not been verified.',
    evidence: 'Only external specifications (240 × 280 px, 1.69", reported RTL8762C) are available without opening the enclosure.',
    sourceLabel: 'Requires teardown / visual inspection',
    implication:
      'A custom firmware image cannot drive the screen without verified LCD controller init commands, SPI/QSPI pins, and backlight PWM pin assignments.',
  },
  {
    id: 'ev-ble-disconnects',
    topic: 'Intermittent BLE Disconnects in nRF Connect',
    category: 'BLE GATT',
    status: 'unverified',
    finding:
      'Reason for periodic disconnects when idle in nRF Connect is not yet confirmed.',
    evidence: 'Reported by user during initial GATT testing.',
    sourceLabel: 'Pending HCI disconnect reason code',
    implication:
      'Common causes on OEM watches include missing app-layer heartbeat commands, pairing/bonding timeout, or Android BLE power management. Check the HCI Disconnect Reason byte in Wireshark (e.g., 0x13 remote user terminated, 0x08 supervision timeout).',
  },
  {
    id: 'ev-custom-firmware-status',
    topic: 'Custom Firmware Feasibility Verdict',
    category: 'RTL8762C Firmware',
    status: 'unverified',
    finding:
      'Custom firmware replacement on the TAGG Verve Neo is NOT confirmed possible today. No public open-source firmware port exists for this model.',
    evidence: 'Missing public bootloader info, unverified Secure Boot state, unknown display IC/pinout, and absent standard OTA/DFU services.',
    sourceLabel: 'Strict evidence audit',
    implication:
      'Start with Notification Mirroring (Track A) for a working bike navigation display immediately, then capture BLE traffic (Track B) before even evaluating display pushes or firmware work.',
  },
];

export const ROADMAP_CHECKLIST: RoadmapCheckItem[] = [
  {
    id: 'chk-noti-access',
    phase: 'notification',
    title: 'Grant CoolWear Pro notification access on Android 15',
    detail:
      'Disable battery optimization for CoolWear Pro so Android does not kill the BLE keepalive loop while riding.',
  },
  {
    id: 'chk-noti-test',
    phase: 'notification',
    title: 'Verify Google Maps or OsmAnd alerts reach the watch',
    detail:
      'Start a short test route and confirm text updates trigger the watch screen wake and display legibly outdoors.',
  },
  {
    id: 'chk-noti-bridge',
    phase: 'notification',
    title: 'Build a compact NotificationListenerService formatter (optional)',
    detail:
      'Parse full navigation notifications into single-glance lines (arrow glyph, turn distance, road name, speed, ETA) matching the HUD Simulator preview.',
  },
  {
    id: 'chk-hci-enable',
    phase: 'capture',
    title: 'Enable Bluetooth HCI snoop log on Android 15',
    detail:
      'Settings → Developer options → Enable Bluetooth HCI snoop log (choose "Filtered" or "Enabled"), then toggle Bluetooth off and back on.',
  },
  {
    id: 'chk-hci-actions',
    phase: 'capture',
    title: 'Record isolated CoolWear Pro actions one at a time',
    detail:
      'Note exact clock times for: (1) initial connect, (2) battery/time sync, (3) one test notification, (4) custom watch face upload, and (5) firmware check.',
  },
  {
    id: 'chk-hci-pull',
    phase: 'capture',
    title: 'Pull btsnoop_hci.log onto your Windows laptop',
    detail:
      'Use Android Platform Tools (`adb`) to export a bugreport zip and extract `FS/data/misc/bluetooth/logs/btsnoop_hci.log`.',
    command: 'adb bugreport verve_neo_capture.zip',
  },
  {
    id: 'chk-hci-filter',
    phase: 'capture',
    title: 'Filter ATT packets in Wireshark',
    detail:
      'Open btsnoop_hci.log in Wireshark and locate the attribute handles mapped to UUIDs B001 (Notify) and B002 (Write). Export the hex strings into the BLE Workbench tab.',
    command: 'btatt.opcode == 0x1b || btatt.opcode == 0x12 || btatt.opcode == 0x52',
  },
  {
    id: 'chk-hci-disconnect',
    phase: 'capture',
    title: 'Inspect BLE disconnect reason code',
    detail:
      'Filter `bthci_evt.code == 0x05` to see whether the watch drops you for timeout (0x08), remote termination (0x13), or connection fail.',
    command: 'bthci_evt.code == 0x05',
  },
  {
    id: 'chk-hw-backup',
    phase: 'hardware',
    title: 'Confirm physical debug access & full flash backup first',
    detail:
      'Only if opening a spare watch: identify exact SoC marking, SPI flash chip, display controller flex markings, and SWD/UART pads. Never flash before verifying a complete backup.',
    caution:
      'Opening the watch breaks water resistance (IP rating). Unverified flashing can permanently brick the device.',
  },
  {
    id: 'chk-hw-bike',
    phase: 'hardware',
    title: 'Verify handlebar mount ergonomics before road use',
    detail:
      'Check glare in direct sunlight, screen auto-timeout length, vibration damping, and USB pogo-pin charging access while mounted.',
  },
];
