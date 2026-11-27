import { NextResponse } from "next/server";

const GONE = {
  error: "Task sub-task checklists were removed. Use project item checklists instead.",
};

/** Task checklists are retired — project items own checklists now. */
export async function GET() {
  return NextResponse.json(GONE, { status: 410 });
}

export async function POST() {
  return NextResponse.json(GONE, { status: 410 });
}

export async function PATCH() {
  return NextResponse.json(GONE, { status: 410 });
}
