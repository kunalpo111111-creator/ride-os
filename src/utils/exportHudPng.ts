import { HudState } from '../types';
import { formatRemaining, formatTurnDistance } from './formatters';

function drawArrow(
  ctx: CanvasRenderingContext2D,
  type: HudState['maneuver'],
  cx: number,
  cy: number,
  size: number,
  color: string
) {
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  const s = size / 96;
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 9.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const drawPath = (fn: () => void, lineWidth = 9.5) => {
    ctx.beginPath();
    ctx.lineWidth = lineWidth;
    fn();
    ctx.stroke();
  };

  if (type === 'straight') {
    drawPath(() => {
      ctx.moveTo(48, 80);
      ctx.lineTo(48, 20);
    });
    drawPath(() => {
      ctx.moveTo(27, 38);
      ctx.lineTo(48, 16);
      ctx.lineTo(69, 38);
    });
  } else if (type === 'left') {
    drawPath(() => {
      ctx.moveTo(64, 80);
      ctx.lineTo(64, 44);
      ctx.quadraticCurveTo(64, 33, 53, 33);
      ctx.lineTo(20, 33);
    });
    drawPath(() => {
      ctx.moveTo(36, 16);
      ctx.lineTo(16, 33);
      ctx.lineTo(36, 50);
    });
  } else if (type === 'right') {
    drawPath(() => {
      ctx.moveTo(32, 80);
      ctx.lineTo(32, 44);
      ctx.quadraticCurveTo(32, 33, 43, 33);
      ctx.lineTo(76, 33);
    });
    drawPath(() => {
      ctx.moveTo(60, 16);
      ctx.lineTo(80, 33);
      ctx.lineTo(60, 50);
    });
  } else if (type === 'slight-left') {
    drawPath(() => {
      ctx.moveTo(60, 80);
      ctx.lineTo(60, 50);
      ctx.lineTo(28, 20);
    });
    drawPath(() => {
      ctx.moveTo(24, 41);
      ctx.lineTo(25, 18);
      ctx.lineTo(47, 22);
    });
  } else if (type === 'slight-right') {
    drawPath(() => {
      ctx.moveTo(36, 80);
      ctx.lineTo(36, 50);
      ctx.lineTo(68, 20);
    });
    drawPath(() => {
      ctx.moveTo(72, 41);
      ctx.lineTo(71, 18);
      ctx.lineTo(49, 22);
    });
  } else if (type === 'sharp-left') {
    drawPath(() => {
      ctx.moveTo(64, 80);
      ctx.lineTo(64, 24);
      ctx.lineTo(22, 50);
    });
    drawPath(() => {
      ctx.moveTo(21, 30);
      ctx.lineTo(19, 53);
      ctx.lineTo(42, 52);
    });
  } else if (type === 'sharp-right') {
    drawPath(() => {
      ctx.moveTo(32, 80);
      ctx.lineTo(32, 24);
      ctx.lineTo(74, 50);
    });
    drawPath(() => {
      ctx.moveTo(75, 30);
      ctx.lineTo(77, 53);
      ctx.lineTo(54, 52);
    });
  } else if (type === 'u-turn-left') {
    drawPath(() => {
      ctx.moveTo(66, 80);
      ctx.lineTo(66, 38);
      ctx.arc(47, 38, 19, 0, Math.PI, true);
      ctx.lineTo(28, 66);
    });
    drawPath(() => {
      ctx.moveTo(13, 51);
      ctx.lineTo(28, 70);
      ctx.lineTo(43, 51);
    });
  } else if (type === 'u-turn-right') {
    drawPath(() => {
      ctx.moveTo(30, 80);
      ctx.lineTo(30, 38);
      ctx.arc(49, 38, 19, Math.PI, 0, false);
      ctx.lineTo(68, 66);
    });
    drawPath(() => {
      ctx.moveTo(53, 51);
      ctx.lineTo(68, 70);
      ctx.lineTo(83, 51);
    });
  } else if (type === 'roundabout') {
    drawPath(() => {
      ctx.moveTo(48, 82);
      ctx.lineTo(48, 64);
    });
    drawPath(() => {
      ctx.arc(48, 46, 18, 0, Math.PI * 2);
    }, 8.5);
    drawPath(() => {
      ctx.moveTo(48, 28);
      ctx.lineTo(48, 14);
    }, 8.5);
    drawPath(() => {
      ctx.moveTo(34, 25);
      ctx.lineTo(48, 11);
      ctx.lineTo(62, 25);
    }, 8.5);
  } else {
    drawPath(() => {
      ctx.arc(48, 40, 22, 0, Math.PI * 2);
    });
    ctx.beginPath();
    ctx.arc(48, 40, 7, 0, Math.PI * 2);
    ctx.fill();
    drawPath(() => {
      ctx.moveTo(48, 62);
      ctx.lineTo(48, 82);
      ctx.moveTo(30, 82);
      ctx.lineTo(66, 82);
    });
  }
  ctx.restore();
}

export function renderHudToCanvas(state: HudState): HTMLCanvasElement {
  const width = 240;
  const height = 280;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const isNight = state.theme === 'night';
  const bg = isNight ? '#000000' : '#FFFFFF';
  const fg = isNight ? '#FFFFFF' : '#0F172A';
  const muted = isNight ? '#94A3B8' : '#475569';
  const accent = isNight ? '#FBBF24' : '#D97706';
  const divider = isNight ? '#1E293B' : '#E2E8F0';
  const surface = isNight ? '#0F172A' : '#F1F5F9';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const arrowColor = state.maneuver === 'arrive' ? (isNight ? '#34D399' : '#059669') : accent;
  const distText = formatTurnDistance(state.distanceToTurnMeters, state.unit);
  const roadText = (state.roadName || 'Unnamed road').slice(0, 22);
  const clockZone = state.clockZone ?? 'none';

  ctx.textAlign = 'center';

  if (clockZone === 'top') {
    // Watch built-in clock sits around y=48..96px — leave y=0..98px completely clear
    if (state.density === 'glance') {
      drawArrow(ctx, state.maneuver, 54, 152, 92, arrowColor);

      ctx.textAlign = 'left';
      ctx.fillStyle = fg;
      ctx.font = '700 42px "Chakra Petch", sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(distText, 108, 122);

      ctx.fillStyle = muted;
      ctx.font = '600 13px "IBM Plex Sans", sans-serif';
      ctx.fillText(state.instruction.slice(0, 16), 108, 169);

      ctx.fillStyle = surface;
      ctx.fillRect(14, 208, 212, 32);
      ctx.textAlign = 'center';
      ctx.fillStyle = fg;
      ctx.font = '600 14px "IBM Plex Sans", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(roadText, width / 2, 224);

      ctx.fillStyle = muted;
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.textBaseline = 'top';
      ctx.fillText(`${formatRemaining(state.remainingKm, state.unit)} · ETA ${state.eta}`, width / 2, 249);
    } else {
      drawArrow(ctx, state.maneuver, 52, 148, 84, arrowColor);

      ctx.textAlign = 'left';
      ctx.fillStyle = fg;
      ctx.font = '700 38px "Chakra Petch", sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(distText, 102, 122);

      ctx.fillStyle = muted;
      ctx.font = '600 13px "IBM Plex Sans", sans-serif';
      ctx.fillText(state.instruction.slice(0, 17), 102, 164);

      ctx.fillStyle = surface;
      ctx.fillRect(14, 198, 212, 30);
      ctx.textAlign = 'center';
      ctx.fillStyle = fg;
      ctx.font = '600 13px "IBM Plex Sans", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(roadText, width / 2, 213);

      ctx.fillStyle = divider;
      ctx.fillRect(14, 236, 212, 1);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = muted;
      ctx.font = '500 9px "JetBrains Mono", monospace';
      ctx.fillText('REM', 16, 244);
      ctx.fillText('ETA', 142, 244);

      ctx.fillStyle = fg;
      ctx.font = '600 15px "JetBrains Mono", monospace';
      ctx.fillText(formatRemaining(state.remainingKm, state.unit), 16, 256);
      ctx.fillText(state.eta, 142, 256);
    }
  } else if (clockZone === 'bottom') {
    if (state.density === 'glance') {
      drawArrow(ctx, state.maneuver, width / 2, 56, 94, arrowColor);
      ctx.fillStyle = fg;
      ctx.font = '700 46px "Chakra Petch", sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(distText, width / 2, 108);

      ctx.fillStyle = surface;
      ctx.fillRect(14, 162, 212, 30);
      ctx.fillStyle = fg;
      ctx.font = '600 13px "IBM Plex Sans", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(roadText, width / 2, 177);

      ctx.fillStyle = muted;
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.textBaseline = 'top';
      ctx.fillText(`${formatRemaining(state.remainingKm, state.unit)} · ETA ${state.eta}`, width / 2, 199);
    } else {
      drawArrow(ctx, state.maneuver, width / 2, 48, 82, arrowColor);
      ctx.fillStyle = fg;
      ctx.font = '700 40px "Chakra Petch", sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(distText, width / 2, 92);

      ctx.fillStyle = muted;
      ctx.font = '600 12px "IBM Plex Sans", sans-serif';
      ctx.fillText(state.instruction.slice(0, 24), width / 2, 134);

      ctx.fillStyle = surface;
      ctx.fillRect(14, 155, 212, 28);
      ctx.fillStyle = fg;
      ctx.font = '600 13px "IBM Plex Sans", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(roadText, width / 2, 169);

      ctx.fillStyle = muted;
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.textBaseline = 'top';
      ctx.fillText(`${formatRemaining(state.remainingKm, state.unit)} · ETA ${state.eta}`, width / 2, 192);
    }
  } else if (state.density === 'glance') {
    drawArrow(ctx, state.maneuver, width / 2, 68, 118, arrowColor);
    ctx.fillStyle = fg;
    ctx.font = '700 50px "Chakra Petch", sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(distText, width / 2, 130);

    ctx.fillStyle = surface;
    ctx.fillRect(14, 196, 212, 34);
    ctx.fillStyle = fg;
    ctx.font = '600 14px "IBM Plex Sans", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(roadText, width / 2, 213);

    ctx.fillStyle = muted;
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.textBaseline = 'top';
    ctx.fillText(`${formatRemaining(state.remainingKm, state.unit)} · ETA ${state.eta}`, width / 2, 246);
  } else {
    drawArrow(ctx, state.maneuver, width / 2, 58, 98, arrowColor);
    ctx.fillStyle = fg;
    ctx.font = '700 44px "Chakra Petch", sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(distText, width / 2, 108);

    ctx.fillStyle = muted;
    ctx.font = '600 13px "IBM Plex Sans", sans-serif';
    ctx.fillText(state.instruction.slice(0, 24), width / 2, 155);

    ctx.fillStyle = surface;
    ctx.fillRect(14, 180, 212, 32);
    ctx.fillStyle = fg;
    ctx.font = '600 14px "IBM Plex Sans", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(roadText, width / 2, 196);

    ctx.fillStyle = divider;
    ctx.fillRect(14, 224, 212, 1);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = muted;
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.fillText('REMAINING', 16, 234);
    ctx.fillText('ETA', 142, 234);

    ctx.fillStyle = fg;
    ctx.font = '600 16px "JetBrains Mono", monospace';
    ctx.fillText(formatRemaining(state.remainingKm, state.unit), 16, 249);
    ctx.fillText(state.eta, 142, 249);
  }

  return canvas;
}

export function exportHudToPng(state: HudState) {
  const canvas = renderHudToCanvas(state);
  const link = document.createElement('a');
  link.download = `verve-neo-hud-240x280-${state.theme}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
