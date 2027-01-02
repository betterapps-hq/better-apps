import { fits, limits } from "./limits.js"
import { isCursor, isObject } from "./places.js"
import type { CursorPeer, CursorPlace, CursorSignal } from "./protocol.js"

type Events = {
  signal(signal: CursorSignal): void
  cursor(id: string, place: CursorPlace | null): void
  changed(direct: boolean): void
}

const label = "better-apps-cursors"
const heartbeatMs = 2000

/** One room-authorized connection. A fresh room pairing is required after any failure. */
export function openDirect(peer: CursorPeer, events: Events) {
  let pc: RTCPeerConnection
  try {
    pc = new RTCPeerConnection({ iceServers: peer.stunUrls.map((url) => ({ urls: url })) })
  } catch {
    return null
  }
  let channel: RTCDataChannel | undefined
  let isOpen = false
  let isClosed = false
  let sent = 0
  let received = 0
  let heardAt = 0
  let beat: ReturnType<typeof setInterval> | undefined
  const timeout = setTimeout(close, 12000)

  function close() {
    if (isClosed) {
      return
    }
    isClosed = true
    clearTimeout(timeout)
    clearInterval(beat)
    pc.close()
    if (isOpen) {
      isOpen = false
      events.changed(false)
    }
  }
  function write(text: string) {
    if (!isOpen) {
      return false
    }
    if (channel?.readyState === "open" && channel.bufferedAmount < limits.messageBytes) {
      try {
        channel.send(text)
        return true
      } catch {
        // The connection can close between checking its state and writing.
      }
    }
    close()
    return false
  }
  function bind(link: RTCDataChannel) {
    if (isClosed || channel || link.label !== label) {
      link.close()
      return
    }
    channel = link
    link.onclose = close
    link.onerror = close
    link.onopen = () => {
      if (isClosed || isOpen) {
        return
      }
      clearTimeout(timeout)
      isOpen = true
      heardAt = Date.now()
      beat = setInterval(() => {
        if (Date.now() - heardAt >= 3 * heartbeatMs) {
          close()
        } else {
          write("ping")
        }
      }, heartbeatMs)
      events.changed(true)
    }
    link.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (!isOpen || typeof data !== "string" || !fits(data, limits.messageBytes)) {
        return
      }
      if (data === "ping") {
        heardAt = Date.now()
        return
      }
      let packet: unknown
      try {
        packet = JSON.parse(data)
      } catch {
        return
      }
      if (!isObject(packet)) {
        return
      }
      const { seq, cursor } = packet
      if (
        typeof seq !== "number" ||
        !Number.isSafeInteger(seq) ||
        seq <= received ||
        (cursor !== null && !isCursor(cursor))
      ) {
        return
      }
      heardAt = Date.now()
      received = seq
      events.cursor(peer.id, cursor)
    }
    if (link.readyState === "open") {
      link.onopen(new Event("open"))
    }
  }

  // Send a complete description in one room message. Stop gathering after a short wait
  // so an unreachable STUN server doesn't block two browsers on the same LAN.
  async function describe(type: "offer" | "answer") {
    if (type === "offer") {
      bind(pc.createDataChannel(label, { ordered: false }))
    }
    await pc.setLocalDescription(type === "offer" ? await pc.createOffer() : await pc.createAnswer())
    if (!isClosed && pc.iceGatheringState !== "complete") {
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer)
          pc.onicegatheringstatechange = null
          resolve()
        }
        const timer = setTimeout(finish, 1800)
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") {
            finish()
          }
        }
      })
    }
    const sdp = pc.localDescription?.sdp
    if (!isClosed && sdp && fits(sdp, 8192)) {
      events.signal({ key: peer.key, type, sdp })
    }
  }
  pc.onconnectionstatechange = () => {
    if (["closed", "disconnected", "failed"].includes(pc.connectionState)) {
      close()
    }
  }
  if (peer.offer) {
    void describe("offer").catch(close)
  } else {
    pc.ondatachannel = (event) => bind(event.channel)
  }

  return {
    id: peer.id,
    close,
    signal(signal: CursorSignal) {
      if (isClosed || signal.key !== peer.key || signal.type !== (peer.offer ? "answer" : "offer")) {
        return
      }
      void pc
        .setRemoteDescription({ type: signal.type, sdp: signal.sdp })
        .then(() => (signal.type === "offer" && !isClosed ? describe("answer") : undefined))
        .catch(close)
    },
    send(cursor: CursorPlace | null) {
      return isOpen && write(JSON.stringify({ seq: ++sent, cursor }))
    }
  }
}
