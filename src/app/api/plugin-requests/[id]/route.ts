import { NextResponse } from 'next/server';

import { requirePlatformApi } from '@/lib/platformAccess';
import { PLUGIN_REQUEST_STATUS_ROLE, isPluginRequestStatus } from '@/lib/pluginRequestRules';
import { setPluginRequestStatus } from '@/lib/pluginRequests';
import { recordingApiGate } from '@/lib/recordingSwitch';

/** PATCH /api/plugin-requests/<id> { status }: staff who can write (CAN_WRITE) mark where a plugin request stands; read-only support can't. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const gate = await requirePlatformApi(PLUGIN_REQUEST_STATUS_ROLE);
  if ('response' in gate) return gate.response;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  let raw: Record<string, unknown>;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!isPluginRequestStatus(raw.status)) return NextResponse.json({ error: 'Unknown status' }, { status: 400 });
  if (!(await setPluginRequestStatus(id, raw.status))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
