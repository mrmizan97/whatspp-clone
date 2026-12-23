import express from 'express';
import http from 'http';
import cors from 'cors';
import {Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
dotenv.config();

import sequelize from './config/database.js';
import authRoutes from './routes/authRoutes.js';
import groupRoutes from './routes/groupRoutes.js';
import messageRoutes from './routes/messageRoutes.js';
import oauthRoutes from './routes/oauthRoutes.js';
import exportRoutes from './routes/exportRoutes.js';
import groupService from './services/groupService.js';

const app = express();
const server = http.createServer(app);
// const io = socketIo(server);//when server/client same app
// Configure CORS for Next.js //when server/client app
const allowedOrigins = [process.env.CLIENT_URL];

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    credentials: true,
  },
});
// Serve static files
// app.use(express.static('public'));
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
const __dirname = dirname(fileURLToPath(import.meta.url));

app.use(express.json());
app.use('/uploads', express.static(join(__dirname, 'uploads')));
app.use(cors({
  origin: allowedOrigins,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.set('io', io);

// ─── Socket auth ─────────────────────────────────────────────────────────────
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  
  // Allow connections without token in development mode
  if (process.env.NODE_ENV !== 'production' && !token) {
    socket.user = { id: socket.id, username: 'guest' };
    return next();
  }
  
  if (!token) return next(new Error('No token'));
  try {
    socket.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    next(new Error('Invalid token'));
  }
});

// OAuth must mount BEFORE messageRoutes because messageRoutes does
// `router.use(authenticate)` at the router level — that middleware fires
// for any path under /api/auth/* regardless of whether messageRoutes
// defines that path. Mounting OAuth first lets its public discovery /
// start / callback endpoints reach their own handlers.
app.use('/api/auth/oauth', oauthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/auth', groupRoutes);
app.use('/api/auth', messageRoutes);
// Exports run in the queue worker (worker.js), not in this process.
app.use('/api/exports', exportRoutes);


// Database tables managed by migrations — run: npx sequelize-cli db:migrate

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`Socket.IO server running on http://localhost:${PORT}`);
});

// Store connected users
const users = new Map();
// Track active group calls: groupId -> { groupName, startedBy, startTime, participants }
const activeGroupCalls = new Map();

// Handle socket connections
io.on('connection', async (socket) => {
  console.log('New user connected:', socket.id);
  socket.join(`user_${socket.user.id}`);

  // Join all group rooms the user belongs to so they receive group broadcasts
  try {
    const myGroups = await groupService.getUserGroups(socket.user.id);
    for (const g of myGroups) socket.join(`group_${g.id}`);
  } catch (err) {
    console.error('Failed to join group rooms:', err.message);
  }

  // Handle user joining
  socket.on('join', (username) => {
    users.set(socket.id, username);
    console.log(`${username} joined the chat`);
    io.emit('user-joined', { username, userCount: users.size });
  });

  // Handle incoming messages
  socket.on('message', (data) => {
    const username = users.get(socket.id);
    io.emit('message', {
      username,
      message: data.message,
      timestamp: new Date().toLocaleTimeString()
    });
  });

  // Handle user typing.
  //
  // Two scopes: either typing in a group room, or typing toward a specific
  // user (DM). Broadcasting globally — the old behaviour — looks broken
  // because Alice's typing indicator shows up while Bob is mid-conversation
  // with someone else. The client sends a context so the server can fan out
  // only to the relevant room.
  socket.on('typing', (payload = {}) => {
    const username = socket.user.username || users.get(socket.id);
    const eventBody = {
      userId: socket.user.id,
      username,
      groupId: payload.groupId ?? null,
      receiverId: payload.receiverId ?? null,
    };
    if (payload.groupId) {
      socket.to(`group_${payload.groupId}`).emit('typing', eventBody);
    } else if (payload.receiverId) {
      socket.to(`user_${payload.receiverId}`).emit('typing', eventBody);
    } else {
      // No context — fall back to broadcasting only to the user's own DM
      // room so we don't spam every connected client (preserves old global
      // behaviour as a soft no-op rather than a full server-wide blast).
    }
  });

  // Explicit stop-typing so the indicator clears as soon as the user blurs
  // the input or sends the message, instead of waiting for a timeout.
  socket.on('stop_typing', (payload = {}) => {
    const eventBody = {
      userId: socket.user.id,
      groupId: payload.groupId ?? null,
      receiverId: payload.receiverId ?? null,
    };
    if (payload.groupId) {
      socket.to(`group_${payload.groupId}`).emit('stop_typing', eventBody);
    } else if (payload.receiverId) {
      socket.to(`user_${payload.receiverId}`).emit('stop_typing', eventBody);
    }
  });

  // ─── Audio/Video Call Signaling ──────────────────────────────────────────
  socket.on('call_request', ({ to, offer, callerName, callType }) => {
    io.to(`user_${to}`).emit('incoming_call', {
      from: socket.user.id,
      callerName: callerName || socket.user.username,
      offer,
      callType: callType || 'audio',
    });
  });

  socket.on('call_accepted', ({ to, answer }) => {
    io.to(`user_${to}`).emit('call_accepted', {
      from: socket.user.id,
      answer,
    });
  });

  socket.on('call_rejected', ({ to }) => {
    io.to(`user_${to}`).emit('call_rejected', {
      from: socket.user.id,
    });
  });

  socket.on('ice_candidate', ({ to, candidate }) => {
    io.to(`user_${to}`).emit('ice_candidate', {
      from: socket.user.id,
      candidate,
    });
  });

  socket.on('call_end', ({ to }) => {
    io.to(`user_${to}`).emit('call_ended', {
      from: socket.user.id,
    });
  });

  // ─── Screen-share signaling (1-to-1) ────────────────────────────────────
  // Track-level swap is done with replaceTrack on the existing PC, so no
  // SDP renegotiation is needed. These events just let the peer's UI show
  // a "<peer> is sharing their screen" indicator.
  socket.on('screen_share_started', ({ to }) => {
    io.to(`user_${to}`).emit('screen_share_started', { from: socket.user.id });
  });

  socket.on('screen_share_stopped', ({ to }) => {
    io.to(`user_${to}`).emit('screen_share_stopped', { from: socket.user.id });
  });

  // ─── Group Call Signaling (WhatsApp-style) ──────────────────────────────

  // Start a group call — track it on server, ring all members
  socket.on('group_call_start', async ({ groupId }) => {
    let groupName = '';
    try {
      const group = await groupService.getGroupById(groupId);
      groupName = group.name;
    } catch {}

    // Create or get existing call
    if (!activeGroupCalls.has(groupId)) {
      activeGroupCalls.set(groupId, {
        groupName,
        startedBy: socket.user.id,
        startTime: Date.now(),
        participants: new Map(), // userId -> { username, status: 'connected' }
      });
    }
    const call = activeGroupCalls.get(groupId);
    call.participants.set(socket.user.id, {
      username: socket.user.username,
      status: 'connected',
    });

    // Notify everyone in the group about the call
    socket.to(`group_${groupId}`).emit('group_call_ring', {
      groupId,
      groupName,
      callerId: socket.user.id,
      callerName: socket.user.username,
      participants: Object.fromEntries(call.participants),
    });

    // Send current state back to caller
    socket.emit('group_call_state', {
      groupId,
      groupName,
      participants: Object.fromEntries(call.participants),
      startTime: call.startTime,
    });
  });

  // Member joins an active group call
  socket.on('group_call_join', ({ groupId }) => {
    const call = activeGroupCalls.get(groupId);
    if (!call) return;

    call.participants.set(socket.user.id, {
      username: socket.user.username,
      status: 'connected',
    });

    // Tell all group members about updated participants
    io.to(`group_${groupId}`).emit('group_call_state', {
      groupId,
      groupName: call.groupName,
      participants: Object.fromEntries(call.participants),
      startTime: call.startTime,
    });

    // Tell existing connected participants to create PC for the new joiner
    socket.to(`group_${groupId}`).emit('group_call_peer_joined', {
      from: socket.user.id,
      username: socket.user.username,
      groupId,
    });
  });

  // WebRTC offer relay (peer-to-peer within group call)
  socket.on('group_call_offer', ({ to, offer, groupId }) => {
    io.to(`user_${to}`).emit('group_call_offer', {
      from: socket.user.id,
      username: socket.user.username,
      offer,
      groupId,
    });
  });

  // WebRTC answer relay
  socket.on('group_call_answer', ({ to, answer, groupId }) => {
    io.to(`user_${to}`).emit('group_call_answer', {
      from: socket.user.id,
      username: socket.user.username,
      answer,
      groupId,
    });
  });

  // ICE candidate relay
  socket.on('group_ice_candidate', ({ to, candidate, groupId }) => {
    io.to(`user_${to}`).emit('group_ice_candidate', {
      from: socket.user.id,
      candidate,
      groupId,
    });
  });

  // Member leaves the call
  socket.on('group_call_leave', ({ groupId }) => {
    const call = activeGroupCalls.get(groupId);
    if (!call) return;

    call.participants.delete(socket.user.id);

    // Notify peers to close PC
    socket.to(`group_${groupId}`).emit('group_call_peer_left', {
      from: socket.user.id,
      groupId,
    });

    // If no one left, end the call
    if (call.participants.size === 0) {
      activeGroupCalls.delete(groupId);
      io.to(`group_${groupId}`).emit('group_call_ended', { groupId });
    } else {
      // Broadcast updated state
      io.to(`group_${groupId}`).emit('group_call_state', {
        groupId,
        groupName: call.groupName,
        participants: Object.fromEntries(call.participants),
        startTime: call.startTime,
      });
    }
  });

  // Check if a group has an active call (for "Join" button)
  socket.on('group_call_check', ({ groupId }, ack) => {
    const call = activeGroupCalls.get(groupId);
    if (call && call.participants.size > 0) {
      ack({
        active: true,
        groupName: call.groupName,
        participants: Object.fromEntries(call.participants),
        startTime: call.startTime,
      });
    } else {
      ack({ active: false });
    }
  });

  // Handle disconnection — also leave any active group calls
  socket.on('disconnect', () => {
    const username = users.get(socket.id);
    if (username) {
      users.delete(socket.id);
      io.emit('user-left', { username, userCount: users.size });
    }

    // Remove from all active group calls
    for (const [groupId, call] of activeGroupCalls.entries()) {
      if (call.participants.has(socket.user.id)) {
        call.participants.delete(socket.user.id);
        io.to(`group_${groupId}`).emit('group_call_peer_left', {
          from: socket.user.id,
          groupId,
        });
        if (call.participants.size === 0) {
          activeGroupCalls.delete(groupId);
          io.to(`group_${groupId}`).emit('group_call_ended', { groupId });
        } else {
          io.to(`group_${groupId}`).emit('group_call_state', {
            groupId,
            groupName: call.groupName,
            participants: Object.fromEntries(call.participants),
            startTime: call.startTime,
          });
        }
      }
    }

    console.log('User disconnected:', socket.id);
  });
});