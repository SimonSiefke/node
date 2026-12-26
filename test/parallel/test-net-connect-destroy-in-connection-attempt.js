'use strict';

// A socket can be destroyed in the 'connectionAttempt' event.

const common = require('../common');
const net = require('net');

const socket = net.connect({ host: '127.0.0.1', port: 1 });
socket.on('connectionAttempt', common.mustCall(() => socket.destroy()));
socket.on('connect', common.mustNotCall());
socket.on('error', common.mustNotCall());
socket.on('close', common.mustCall());
