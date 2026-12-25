import type { ConnectionStatus } from '../types';
import { DEFAULT_ICE_SERVERS } from '../utils/constants';

export type SignalPayload =
  | { kind: 'offer'; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | { kind: 'answer'; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | { kind: 'ice'; from: string; to: string; candidate: RTCIceCandidateInit };

interface PeerEntry {
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  audioEl: HTMLAudioElement;
  restartAttempts: number;
}

interface WebRTCEngineOptions {
  selfUserId: string;
  onSignal: (payload: SignalPayload) => void;
  onPeerStatusChange: (peerId: string, status: ConnectionStatus) => void;
  onRemoteStream?: (peerId: string, stream: MediaStream) => void;
}

/**
 * Native WebRTC peer-to-peer audio-only mesh engine using the Perfect Negotiation
 * pattern to prevent SDP glare and duplicate connections.
 *
 * NOTE: Audio flows directly between browsers (never through Supabase or Vercel).
 * STUN-only connectivity cannot guarantee direct connections behind strict NATs.
 */
export class WebRTCEngine {
  private readonly selfUserId: string;
  private readonly onSignal: WebRTCEngineOptions['onSignal'];
  private readonly onPeerStatusChange: WebRTCEngineOptions['onPeerStatusChange'];
  private readonly onRemoteStream?: WebRTCEngineOptions['onRemoteStream'];

  private readonly peers = new Map<string, PeerEntry>();
  private localStream: MediaStream | null = null;
  private audioAllowed = false;

  constructor(options: WebRTCEngineOptions) {
    this.selfUserId = options.selfUserId;
    this.onSignal = options.onSignal;
    this.onPeerStatusChange = options.onPeerStatusChange;
    this.onRemoteStream = options.onRemoteStream;
  }

  setLocalStream(stream: MediaStream | null): void {
    this.localStream = stream;
    const track = stream?.getAudioTracks()[0] ?? null;

    if (track) {
      track.enabled = this.audioAllowed;
    }

    for (const [, entry] of this.peers) {
      const audioTransceiver = entry.pc
        .getTransceivers()
        .find((t) => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio');
      const sender =
        audioTransceiver?.sender ??
        entry.pc.getSenders().find((s) => s.track?.kind === 'audio' || !s.track);
      if (sender) {
        sender.replaceTrack(track).catch(() => {
          // Track replacement can fail briefly during teardown.
        });
      } else if (track && stream) {
        entry.pc.addTrack(track, stream);
      }
    }
  }

  /**
   * Enforces computed MICROPHONE_ALLOWED on the outgoing MediaStream audio track.
   * Does not destroy the underlying microphone session.
   */
  setAudioAllowed(allowed: boolean): void {
    this.audioAllowed = allowed;
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = allowed;
      }
    }
  }

  getPeerIds(): string[] {
    return Array.from(this.peers.keys());
  }

  ensurePeer(peerId: string): void {
    if (peerId === this.selfUserId || this.peers.has(peerId)) {
      return;
    }
    this.createPeerEntry(peerId);
  }

  removePeer(peerId: string): void {
    const entry = this.peers.get(peerId);
    if (!entry) return;

    this.peers.delete(peerId);
    entry.pc.onicecandidate = null;
    entry.pc.onnegotiationneeded = null;
    entry.pc.onconnectionstatechange = null;
    entry.pc.oniceconnectionstatechange = null;
    entry.pc.ontrack = null;
    entry.pc.close();

    entry.audioEl.pause();
    entry.audioEl.srcObject = null;
    entry.audioEl.remove();

    this.onPeerStatusChange(peerId, 'disconnected');
  }

  async handleSignal(signal: SignalPayload): Promise<void> {
    if (signal.to !== this.selfUserId || signal.from === this.selfUserId) {
      return;
    }

    const entry = this.peers.get(signal.from) ?? this.createPeerEntry(signal.from);
    const polite = this.selfUserId.localeCompare(signal.from) > 0;

    try {
      if (signal.kind === 'offer' || signal.kind === 'answer') {
        const readyForOffer =
          !entry.makingOffer &&
          (entry.pc.signalingState === 'stable' || entry.isSettingRemoteAnswerPending);
        const offerCollision = signal.kind === 'offer' && !readyForOffer;

        entry.ignoreOffer = !polite && offerCollision;
        if (entry.ignoreOffer) {
          return;
        }

        entry.isSettingRemoteAnswerPending = signal.kind === 'answer';
        try {
          if (offerCollision && polite && entry.pc.signalingState !== 'stable') {
            await Promise.all([
              entry.pc.setLocalDescription({ type: 'rollback' }),
              entry.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp)),
            ]);
          } else {
            await entry.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          }
        } finally {
          entry.isSettingRemoteAnswerPending = false;
        }

        // Flush any ICE candidates received before remote description was set.
        if (entry.pendingCandidates.length > 0) {
          const queued = entry.pendingCandidates.splice(0);
          for (const candidate of queued) {
            await entry.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
          }
        }

        if (signal.kind === 'offer') {
          await entry.pc.setLocalDescription();
          if (entry.pc.localDescription) {
            this.onSignal({
              kind: 'answer',
              from: this.selfUserId,
              to: signal.from,
              sdp: entry.pc.localDescription.toJSON(),
            });
          }
        }
      } else if (signal.kind === 'ice') {
        if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
          await entry.pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
        } else {
          entry.pendingCandidates.push(signal.candidate);
        }
      }
    } catch {
      if (!entry.ignoreOffer) {
        this.onPeerStatusChange(signal.from, 'failed');
      }
    }
  }

  destroy(): void {
    for (const peerId of Array.from(this.peers.keys())) {
      this.removePeer(peerId);
    }
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        track.stop();
      }
      this.localStream = null;
    }
  }

  private createPeerEntry(peerId: string): PeerEntry {
    const pc = new RTCPeerConnection({ iceServers: DEFAULT_ICE_SERVERS });

    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.dataset.peerId = peerId;
    audioEl.style.display = 'none';
    document.body.appendChild(audioEl);

    const entry: PeerEntry = {
      pc,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingCandidates: [],
      audioEl,
      restartAttempts: 0,
    };

    this.peers.set(peerId, entry);
    this.onPeerStatusChange(peerId, 'connecting');

    if (this.localStream && this.localStream.getAudioTracks().length > 0) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = this.audioAllowed;
        pc.addTrack(track, this.localStream);
      }
    } else {
      // Always create an audio transceiver so negotiation fires immediately even
      // while getUserMedia() is pending or when a peer joins in listen-only mode.
      pc.addTransceiver('audio', { direction: 'sendrecv' });
    }

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        this.onSignal({
          kind: 'ice',
          from: this.selfUserId,
          to: peerId,
          candidate: candidate.toJSON(),
        });
      }
    };

    pc.onnegotiationneeded = async () => {
      if (entry.makingOffer || pc.signalingState !== 'stable') {
        return;
      }
      try {
        entry.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription) {
          this.onSignal({
            kind: 'offer',
            from: this.selfUserId,
            to: peerId,
            sdp: pc.localDescription.toJSON(),
          });
        }
      } catch {
        // Glare/teardown errors handled by Perfect Negotiation.
      } finally {
        entry.makingOffer = false;
      }
    };

    pc.ontrack = (event) => {
      const remoteStream = event.streams[0] ?? new MediaStream([event.track]);
      entry.audioEl.srcObject = remoteStream;
      entry.audioEl.play().catch(() => {
        // Browser autoplay policy may require user gesture if joined silently.
      });
      this.onRemoteStream?.(peerId, remoteStream);
    };

    const handleStateChange = () => {
      const state = pc.connectionState;
      const iceState = pc.iceConnectionState;

      if (state === 'connected' || iceState === 'connected' || iceState === 'completed') {
        entry.restartAttempts = 0;
        this.onPeerStatusChange(peerId, 'connected');
      } else if (state === 'failed' || iceState === 'failed') {
        if (entry.restartAttempts < 2) {
          entry.restartAttempts += 1;
          this.onPeerStatusChange(peerId, 'connecting');
          try {
            pc.restartIce();
          } catch {
            this.onPeerStatusChange(peerId, 'failed');
          }
        } else {
          this.onPeerStatusChange(peerId, 'failed');
        }
      } else if (state === 'disconnected' || iceState === 'disconnected') {
        this.onPeerStatusChange(peerId, 'connecting');
      } else if (state === 'closed') {
        this.onPeerStatusChange(peerId, 'disconnected');
      }
    };

    pc.onconnectionstatechange = handleStateChange;
    pc.oniceconnectionstatechange = handleStateChange;

    return entry;
  }
}
