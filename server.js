const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const nodemailer = require('nodemailer');
const fs = require('fs');
const { Pool } = require('pg');
const { v4: uuidv4 } = require('uuid');
const jwt = require('jsonwebtoken');

const app = express();
const port = 3000;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Configuración de PostgreSQL
const pool = new Pool({
  user: 'postgres',
  host: 'localhost',
  database: 'Historias_Clinicas_DB',
  password: '1004532462',
  port: 5432,
});

// Clave secreta JWT
const JWT_SECRET = 'your-secret-key-123456';

// Configuración de Multer (subida de archivos)
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir);
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + '-' + file.originalname);
  },
});
const upload = multer({
  storage: storage,
  limits: {
    fileSize: 1.5 * 1024 * 1024, // 1.5 MB
  },
});

// Configuración de Nodemailer
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: 'paolalejandrayepez2001@gmail.com',
    pass: 'your-app-password', // ⚠️ reemplaza con tu contraseña de aplicación
  },
});

// Inicializar base de datos
const initDB = async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS solicitudes (
        id SERIAL PRIMARY KEY,
        token UUID UNIQUE NOT NULL,
        email_solicitante VARCHAR(255) NOT NULL,
        nombre_solicitante VARCHAR(255) NOT NULL,
        tipo_solicitud VARCHAR(50) NOT NULL,
        quien_autoriza VARCHAR(255) NOT NULL,
        motivo TEXT NOT NULL,
        id_ingreso VARCHAR(255) NOT NULL,
        doc_paciente VARCHAR(255) NOT NULL,
        fecha_historia DATE NOT NULL,
        tipo_atencion VARCHAR(255) NOT NULL,
        adjunto VARCHAR(255) NOT NULL,
        fecha_solicitud TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        estado VARCHAR(50) NOT NULL DEFAULT 'Pendiente',
        decision_coordinador VARCHAR(50),
        fecha_decision TIMESTAMPTZ
      )
    `);
    console.log('Base de datos inicializada correctamente');
  } catch (err) {
    console.error('Error al inicializar la base de datos:', err);
  }
};
initDB();

// 1. Crear nueva solicitud
app.post('/solicitudes', upload.single('adjunto'), async (req, res) => {
  try {
    const token = uuidv4();
    const {
      emailSolicitante,
      nombreSolicitante,
      tipoSolicitud,
      quienAutoriza,
      motivo,
      idIngreso,
      docPaciente,
      fechaHistoria,
      tipoAtencion
    } = req.body;

    if (!req.file) {
      return res.status(400).json({ error: 'El archivo adjunto es obligatorio.' });
    }

    const result = await pool.query(`
      INSERT INTO solicitudes (
        token, email_solicitante, nombre_solicitante, tipo_solicitud, 
        quien_autoriza, motivo, id_ingreso, doc_paciente, 
        fecha_historia, tipo_atencion, adjunto, fecha_solicitud
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP)
      RETURNING id
    `, [
      token,
      emailSolicitante,
      nombreSolicitante, 
      tipoSolicitud,
      quienAutoriza,
      motivo,
      idIngreso,
      docPaciente,
      fechaHistoria,
      tipoAtencion,
      req.file.path
    ]);

    const solicitudId = result.rows[0].id;

    res.status(201).json({
      mensaje: 'Solicitud enviada con éxito.',
      id: solicitudId,
    });

  } catch (error) {
    console.error('Error al procesar la solicitud:', error);
    res.status(500).json({ error: 'Error interno del servidor al procesar la solicitud.' });
  }
});

// 2. Login
app.post('/login', (req, res) => {
  const { username, password } = req.body;
  if (username === 'admin' && password === '1234') {
    const token = jwt.sign({ user: 'admin', role: 'coordinador' }, JWT_SECRET, { expiresIn: '1h' });
    res.json({ token });
  } else {
    res.status(401).json({ error: 'Credenciales inválidas' });
  }
});

// Middleware autenticación
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.sendStatus(401);

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.sendStatus(403);
    req.user = user;
    next();
  });
};

// 3. Obtener solicitudes (lista)
app.get('/solicitudes-list', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM solicitudes ORDER BY fecha_solicitud DESC');
    res.json(result.rows);
  } catch (error) {
    console.error('Error al obtener solicitudes:', error);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
});

// 4. Obtener una solicitud por ID
app.get('/solicitudes/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('SELECT * FROM solicitudes WHERE id = $1', [id]);
    if (result.rows.length > 0) {
      res.json(result.rows[0]);
    } else {
      res.status(404).json({ error: 'Solicitud no encontrada.' });
    }
  } catch (error) {
    console.error('Error al obtener solicitud:', error);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
});

// 5. Procesar decisión (Aceptar/Rechazar)
app.put('/solicitudes/:token', async (req, res) => {
  try {
    const { token } = req.params;
    const { decision, observaciones } = req.body;

    if (!['Aceptada', 'Rechazada'].includes(decision)) {
      return res.status(400).json({ error: 'Decisión inválida.' });
    }

    const solicitudResult = await pool.query(`
      UPDATE solicitudes SET estado = $1, decision_coordinador = $2, fecha_decision = CURRENT_TIMESTAMP
      WHERE token = $3 RETURNING *
    `, [decision, observaciones, token]);

    if (solicitudResult.rows.length === 0) {
      return res.status(404).json({ error: 'Token inválido o solicitud no encontrada.' });
    }

    res.json({ mensaje: `Solicitud ${decision.toLowerCase()} exitosamente.` });
  } catch (error) {
    console.error('Error al procesar decisión:', error);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
});

// 6. Ruta de prueba
app.get('/test', (req, res) => {
  res.json({ mensaje: 'API funcionando correctamente' });
});

// 7. Nueva ruta para enviar correos
app.post('/enviar-correo', async (req, res) => {
  const { tipoCorreo, datos } = req.body;

  if (!tipoCorreo || !datos) {
    return res.status(400).json({ error: "tipoCorreo y datos son obligatorios" });
  }

  let mailOptions;

  switch (tipoCorreo) {
    case 'notificacion_coordinador':
      mailOptions = {
        from: 'paolalejandrayepez2001@gmail.com',
        to: datos.quienAutoriza, // correo del coordinador
        subject: 'Nueva Solicitud de Historia Clínica',
        html: `
          <h2>Detalles de la Solicitud</h2>
          <p><strong>Solicitante:</strong> ${datos.nombreSolicitante}</p>
          <p><strong>Tipo de Solicitud:</strong> ${datos.tipoSolicitud}</p>
          <p><strong>Motivo:</strong> ${datos.motivo}</p>
          <p><strong>ID Ingreso:</strong> ${datos.idIngreso}</p>
          <p><strong>Documento Paciente:</strong> ${datos.docPaciente}</p>
          <p><strong>Fecha Historia:</strong> ${datos.fechaHistoria}</p>
          <p><strong>Tipo de Atención:</strong> ${datos.tipoAtencion}</p>
          <br>
          <a href="http://localhost:5173/dashboard?token=${datos.token}">Gestionar Solicitud</a>
        `
      };
      break;

    default:
      return res.status(400).json({ error: "Tipo de correo no soportado." });
  }

  try {
    await transporter.sendMail(mailOptions);
    res.json({ mensaje: "Correo enviado correctamente" });
  } catch (err) {
    console.error("Error enviando correo:", err);
    res.status(500).json({ error: "No se pudo enviar el correo." });
  }
});

// Home
app.get('/', (req, res) => {
  res.send('Servidor de Solicitudes de Historias Clínicas en línea.');
});

// Iniciar servidor
app.listen(port, () => {
  console.log(`Servidor backend ejecutándose en http://localhost:${port}`);
});