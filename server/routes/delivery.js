// Delivery addresses. Only the verifier saves reports; read roles are checked here and in the service.
const express = require('express');
const multer = require('multer');
const path = require('node:path');
const fs = require('node:fs');
const { ROLES, requireRole } = require('../auth');
const { parseId } = require('../services/errors');
const delivery = require('../services/delivery');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

router.post('/reports', requireRole(ROLES.VERIFIER), (req, res) => {
  res.status(201).json(delivery.createReceivingReport(req.session.user, req.body));
});

router.get('/reports', requireRole(ROLES.VERIFIER, ROLES.PURCHASER, ROLES.OWNER, ROLES.CUSTODIAN), (req, res) => {
  res.json(delivery.listReports(req.session.user, req.query));
});

router.get('/late', requireRole(ROLES.PURCHASER, ROLES.OWNER), (req, res) => {
  delivery.alertLateDeliveries();
  res.json(delivery.listLateDeliveries());
});

router.get('/reports/:id', requireRole(ROLES.VERIFIER, ROLES.PURCHASER, ROLES.OWNER, ROLES.CUSTODIAN), (req, res) => {
  res.json(delivery.getReport(req.session.user, parseId(req.params.id)));
});

router.post('/reports/:id/photos', requireRole(ROLES.VERIFIER), upload.single('photo'), (req, res) => {
  res.status(201).json(delivery.addPhoto(req.session.user, parseId(req.params.id), req.file));
});

router.get('/photos/:attachmentId', requireRole(ROLES.VERIFIER, ROLES.PURCHASER, ROLES.OWNER, ROLES.CUSTODIAN), (req, res) => {
  const photo = delivery.getPhoto(req.session.user, parseId(req.params.attachmentId));
  if (!fs.existsSync(photo.FilePath)) {
    return res.status(404).json({ error: 'Photo not found.' });
  }
  res.setHeader('Content-Type', photo.MimeType || 'application/octet-stream');
  res.sendFile(path.resolve(photo.FilePath));
});

module.exports = router;
