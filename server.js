// server.js
import express from "express";
import sqlite3 from "sqlite3";
import bodyParser from "body-parser";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import multer from "multer";
import session from "express-session";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 80;

// Middleware
app.use(bodyParser.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));

// Sessão simples
app.use(session({
  secret: "um-segredo-top-123",
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 1000 * 60 * 60 * 8 } // 8 horas
}));

// DB
const db = new sqlite3.Database("database.sqlite", (err) => {
  if (err) {
    console.error("Erro ao conectar com SQLite:", err.message);
  } else {
    console.log("Conectado ao SQLite database");
  }
});

// Função para verificar se coluna existe
function columnExists(tableName, columnName, callback) {
  db.all(`PRAGMA table_info(${tableName})`, (err, rows) => {
    if (err) {
      console.error("Erro ao verificar coluna:", err);
      callback(err, false);
      return;
    }
    const exists = rows.some(row => row.name === columnName);
    callback(null, exists);
  });
}

// cria tabelas iniciais (users + registros)
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      password TEXT,
      role TEXT,
      theme TEXT DEFAULT 'dark'
    )
  `);

  // Tabela de registros de estudo atualizada com assuntos
  db.run(`
    CREATE TABLE IF NOT EXISTS registros_estudo (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER,
      semana INTEGER,
      dia TEXT,
      materia TEXT,
      teoria REAL,
      exercicio REAL,
      correcao REAL,
      revisao REAL,
      tempo_liquido REAL,
      acertos INTEGER,
      total INTEGER,
      rendimento REAL,
      assuntos TEXT DEFAULT '[]',
      data_envio TEXT,
      FOREIGN KEY(usuario_id) REFERENCES users(id)
    )
  `);

  // Verificar e adicionar coluna assuntos se não existir (para migração)
  setTimeout(() => {
    columnExists('registros_estudo', 'assuntos', (err, exists) => {
      if (err) return;
      if (!exists) {
        db.run("ALTER TABLE registros_estudo ADD COLUMN assuntos TEXT DEFAULT '[]'", (err) => {
          if (err && !err.message.includes('duplicate column name')) {
            console.error("Erro ao adicionar coluna assuntos:", err);
          }
        });
      }
    });
  }, 100);

  // Verificar e adicionar coluna theme se não existir
  setTimeout(() => {
    columnExists('users', 'theme', (err, exists) => {
      if (err) return;
      if (!exists) {
        db.run("ALTER TABLE users ADD COLUMN theme TEXT DEFAULT 'dark'", (err) => {
          if (err && !err.message.includes('duplicate column name')) {
            console.error("Erro ao adicionar coluna theme:", err);
          } else {
            console.log("✅ Coluna theme adicionada à tabela users");
          }
        });
      }
    });
  }, 100);

  // usuários padrão (dev/admin/usuario)
  db.run(
    `INSERT OR IGNORE INTO users (username, password, role) VALUES 
     ('dev','root123','dev'),
     ('admin','1234','admin'),
     ('usuario','1234','user')`
  );

  // tabela de metas por usuário (histórico)
  db.run(`
    CREATE TABLE IF NOT EXISTS user_metas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER,
      meta_valor INTEGER,
      descricao TEXT,
      criado_por INTEGER,
      data_criacao TEXT,
      FOREIGN KEY(usuario_id) REFERENCES users(id),
      FOREIGN KEY(criado_por) REFERENCES users(id)
    )
  `);

  // Tabela para metas de tempo por matéria
  db.run(`
    CREATE TABLE IF NOT EXISTS user_metas_tempo (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER,
      materia TEXT,
      semana INTEGER,
      meta_tempo INTEGER,
      criado_por INTEGER,
      data_criacao TEXT,
      FOREIGN KEY(usuario_id) REFERENCES users(id),
      FOREIGN KEY(criado_por) REFERENCES users(id)
    )
  `);

  // Tabela para progresso das metas
  db.run(`
    CREATE TABLE IF NOT EXISTS meta_progresso (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER,
      meta_id INTEGER,
      concluido BOOLEAN DEFAULT 0,
      data_conclusao TEXT,
      FOREIGN KEY(usuario_id) REFERENCES users(id)
    )
  `);

  // Tabela de simulados
  db.run(`
    CREATE TABLE IF NOT EXISTS simulados (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER,
      nome_simulado TEXT,
      linguagens INTEGER,
      humanas INTEGER,
      exatas INTEGER,
      natureza INTEGER,
      data_envio TEXT,
      FOREIGN KEY(usuario_id) REFERENCES users(id)
    )
  `);

  // ========== TABELAS PARA SISTEMA DE APROVAÇÃO ==========
  
  // Tabela para solicitações de registro pendentes
  db.run(`
    CREATE TABLE IF NOT EXISTS pending_registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      requested_at TEXT DEFAULT (datetime('now')),
      status TEXT DEFAULT 'pending'
    )
  `, (err) => {
    if (err) {
      console.error("❌ Erro ao criar tabela pending_registrations:", err);
    } else {
      console.log("✅ Tabela pending_registrations verificada/criada");
    }
  });

  // Tabela para logs de aprovação/rejeição
  db.run(`
    CREATE TABLE IF NOT EXISTS registration_approvals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pending_registration_id INTEGER,
      admin_id INTEGER,
      action TEXT,
      processed_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(pending_registration_id) REFERENCES pending_registrations(id),
      FOREIGN KEY(admin_id) REFERENCES users(id)
    )
  `, (err) => {
    if (err) {
      console.error("❌ Erro ao criar tabela registration_approvals:", err);
    } else {
      console.log("✅ Tabela registration_approvals verificada/criada");
    }
  });
});

// Tabela para sistema de filiação
db.run(`
  CREATE TABLE IF NOT EXISTS filiacoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER,
    aluno_id INTEGER,
    data_filiacao TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(admin_id) REFERENCES users(id),
    FOREIGN KEY(aluno_id) REFERENCES users(id),
    UNIQUE(admin_id, aluno_id)
  )
`);

// Rota para adicionar filiação
app.post("/filiacao", requireMinRole("admin"), (req, res) => {
  const adminId = req.session.user.id;
  const { alunoId } = req.body;

  if (!alunoId) {
    return res.status(400).json({ success: false, message: "alunoId é obrigatório" });
  }

  // Verificar se o aluno existe e é um usuário comum
  db.get("SELECT id, role FROM users WHERE id = ?", [alunoId], (err, row) => {
    if (err) {
      console.error("Erro ao verificar aluno:", err);
      return res.status(500).json({ success: false, message: "Erro no servidor" });
    }
    if (!row) {
      return res.status(404).json({ success: false, message: "Aluno não encontrado" });
    }
    if (row.role !== 'user') {
      return res.status(400).json({ success: false, message: "Só é possível filiar usuários comuns" });
    }

    // Inserir a filiação
    db.run(
      "INSERT OR IGNORE INTO filiacoes (admin_id, aluno_id) VALUES (?, ?)",
      [adminId, alunoId],
      function(err) {
        if (err) {
          console.error("Erro ao criar filiação:", err);
          return res.status(500).json({ success: false, message: "Erro ao filiar aluno" });
        }
        if (this.changes === 0) {
          return res.status(400).json({ success: false, message: "Aluno já é filiado" });
        }
        res.json({ success: true, message: "Aluno filiado com sucesso" });
      }
    );
  });
});

// Rota para remover filiação
app.delete("/filiacao/:alunoId", requireMinRole("admin"), (req, res) => {
  const adminId = req.session.user.id;
  const { alunoId } = req.params;

  db.run(
    "DELETE FROM filiacoes WHERE admin_id = ? AND aluno_id = ?",
    [adminId, alunoId],
    function(err) {
      if (err) {
        console.error("Erro ao remover filiação:", err);
        return res.status(500).json({ success: false, message: "Erro ao remover filiação" });
      }
      if (this.changes === 0) {
        return res.status(404).json({ success: false, message: "Filiação não encontrada" });
      }
      res.json({ success: true, message: "Filiação removida com sucesso" });
    }
  );
});

// Rota para listar os alunos filiados ao admin logado
app.get("/meus-filiados", requireMinRole("admin"), (req, res) => {
  const adminId = req.session.user.id;

  db.all(
    `SELECT u.id, u.username, u.role, f.data_filiacao
     FROM filiacoes f
     JOIN users u ON f.aluno_id = u.id
     WHERE f.admin_id = ?
     ORDER BY u.username`,
    [adminId],
    (err, rows) => {
      if (err) {
        console.error("Erro ao buscar filiados:", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar filiados" });
      }
      res.json({ success: true, filiados: rows });
    }
  );
});

// ========== ROTAS DE DEBUG (REMOVA EM PRODUÇÃO) ==========
app.get("/debug-pending", (req, res) => {
  db.all("SELECT * FROM pending_registrations", [], (err, rows) => {
    if (err) {
      console.error("Erro no debug:", err);
      return res.status(500).json({ error: err.message });
    }
    res.json({ pendingRegistrations: rows });
  });
});

app.get("/debug-table-structure", (req, res) => {
  db.all("PRAGMA table_info(pending_registrations)", [], (err, rows) => {
    if (err) {
      console.error("Erro no debug:", err);
      return res.status(500).json({ error: err.message });
    }
    res.json({ tableStructure: rows });
  });
});

// ========== SISTEMA DE REGISTRO COM APROVAÇÃO ==========

// Rota para solicitar registro (substitui o cadastro direto)
app.post("/request-registration", (req, res) => {
  const { name, email, username, password } = req.body;

  console.log('📥 Dados recebidos no request-registration:', { name, email, username, password: password ? '***' : 'undefined' });

  // Validações básicas
  if (!name || !email || !username || !password) {
    console.log('❌ Campos obrigatórios faltando');
    return res.status(400).json({ success: false, message: "Todos os campos são obrigatórios." });
  }

  if (password.length < 6) {
    console.log('❌ Senha muito curta');
    return res.status(400).json({ success: false, message: "A senha deve ter pelo menos 6 caracteres." });
  }

  // Verificar se username já existe (em users ou pending_registrations)
  const checkSql = `
    SELECT username FROM users WHERE username = ?
    UNION
    SELECT username FROM pending_registrations WHERE username = ? AND status = 'pending'
  `;

  console.log('🔍 Verificando username:', username);

  db.get(checkSql, [username, username], (err, row) => {
    if (err) {
      console.error("❌ Erro ao verificar username:", err);
      return res.status(500).json({ success: false, message: "Erro no servidor." });
    }

    if (row) {
      console.log('❌ Username já existe:', username);
      return res.status(400).json({ success: false, message: "Nome de usuário já está em uso." });
    }

    // Verificar se email já existe
    const checkEmailSql = `
      SELECT email FROM users WHERE email = ?
      UNION
      SELECT email FROM pending_registrations WHERE email = ? AND status = 'pending'
    `;

    console.log('🔍 Verificando email:', email);

    db.get(checkEmailSql, [email, email], (err, emailRow) => {
      if (err) {
        console.error("❌ Erro ao verificar email:", err);
        return res.status(500).json({ success: false, message: "Erro no servidor." });
      }

      if (emailRow) {
        console.log('❌ Email já existe:', email);
        return res.status(400).json({ success: false, message: "E-mail já está em uso." });
      }

      // Inserir na tabela de pending_registrations
      const insertSql = `
        INSERT INTO pending_registrations (name, email, username, password)
        VALUES (?, ?, ?, ?)
      `;

      console.log('💾 Tentando inserir na pending_registrations...');

      db.run(insertSql, [name, email, username, password], function(err) {
        if (err) {
          console.error("❌ Erro ao salvar solicitação de registro:", err);
          return res.status(500).json({ success: false, message: "Erro ao processar solicitação." });
        }

        console.log('✅ Solicitação salva com ID:', this.lastID);
        
        res.json({ 
          success: true, 
          message: "Solicitação de registro enviada com sucesso! Aguarde a aprovação do administrador." 
        });
      });
    });
  });
});

// Rota alternativa simples para teste
app.post("/test-registration", (req, res) => {
  const { name, email, username, password } = req.body;
  console.log("📨 Dados recebidos no test-registration:", req.body);

  // Inserção direta sem validações complexas
  const sql = `INSERT INTO pending_registrations (name, email, username, password) VALUES (?, ?, ?, ?)`;
  
  db.run(sql, [name, email, username, password], function(err) {
    if (err) {
      console.error("❌ Erro na inserção simples:", err);
      return res.status(500).json({ 
        success: false, 
        message: "Erro: " + err.message 
      });
    }
    
    console.log("✅ Inserção simples bem-sucedida, ID:", this.lastID);
    res.json({ 
      success: true, 
      message: "Registro de teste salvo com sucesso!",
      id: this.lastID
    });
  });
});

// Rota para listar solicitações pendentes (apenas admin)
app.get("/pending-registrations", requireMinRole("admin"), (req, res) => {
  const sql = `
    SELECT id, name, email, username, requested_at 
    FROM pending_registrations 
    WHERE status = 'pending'
    ORDER BY requested_at DESC
  `;

  db.all(sql, [], (err, rows) => {
    if (err) {
      console.error("Erro ao buscar solicitações pendentes:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar solicitações." });
    }
    res.json({ success: true, pendingRegistrations: rows });
  });
});

// Rota para aprovar registro
app.post("/approve-registration", requireMinRole("admin"), (req, res) => {
  const { pendingId } = req.body;
  const adminId = req.session.user.id;

  console.log('✅ Aprovando registro:', { pendingId, adminId });

  // Buscar dados da solicitação
  db.get("SELECT * FROM pending_registrations WHERE id = ? AND status = 'pending'", [pendingId], (err, row) => {
    if (err) {
      console.error("Erro ao buscar solicitação:", err);
      return res.status(500).json({ success: false, message: "Erro no servidor." });
    }

    if (!row) {
      return res.status(404).json({ success: false, message: "Solicitação não encontrada." });
    }

    console.log('📋 Dados da solicitação:', row);

    // Inserir usuário na tabela users
    db.run(
      "INSERT INTO users (username, password, role) VALUES (?, ?, ?)",
      [row.username, row.password, 'user'],
      function(err) {
        if (err) {
          console.error("Erro ao criar usuário:", err);
          return res.status(500).json({ success: false, message: "Erro ao criar usuário." });
        }

        const userId = this.lastID;
        console.log('👤 Usuário criado com ID:', userId);

        // Atualizar status da solicitação
        db.run(
          "UPDATE pending_registrations SET status = 'approved' WHERE id = ?",
          [pendingId],
          function(err) {
            if (err) {
              console.error("Erro ao atualizar solicitação:", err);
              return res.status(500).json({ success: false, message: "Erro ao atualizar solicitação." });
            }

            // Registrar a aprovação
            db.run(
              "INSERT INTO registration_approvals (pending_registration_id, admin_id, action) VALUES (?, ?, ?)",
              [pendingId, adminId, 'approved'],
              function(err) {
                if (err) {
                  console.error("Erro ao registrar aprovação:", err);
                }

                console.log('📝 Aprovação registrada para pendingId:', pendingId);
                
                res.json({ 
                  success: true, 
                  message: "Usuário aprovado com sucesso!",
                  userId: userId
                });
              }
            );
          }
        );
      }
    );
  });
});

// Rota para rejeitar registro
app.post("/reject-registration", requireMinRole("admin"), (req, res) => {
  const { pendingId } = req.body;
  const adminId = req.session.user.id;

  console.log('❌ Rejeitando registro:', { pendingId, adminId });

  // Verificar se a solicitação existe e está pendente
  db.get("SELECT id FROM pending_registrations WHERE id = ? AND status = 'pending'", [pendingId], (err, row) => {
    if (err) {
      console.error("Erro ao buscar solicitação:", err);
      return res.status(500).json({ success: false, message: "Erro no servidor." });
    }

    if (!row) {
      return res.status(404).json({ success: false, message: "Solicitação não encontrada." });
    }

    // Atualizar status para rejeitado
    db.run(
      "UPDATE pending_registrations SET status = 'rejected' WHERE id = ?",
      [pendingId],
      function(err) {
        if (err) {
          console.error("Erro ao rejeitar solicitação:", err);
          return res.status(500).json({ success: false, message: "Erro ao rejeitar solicitação." });
        }

        // Registrar a rejeição
        db.run(
          "INSERT INTO registration_approvals (pending_registration_id, admin_id, action) VALUES (?, ?, ?)",
          [pendingId, adminId, 'rejected'],
          function(err) {
            if (err) {
              console.error("Erro ao registrar rejeição:", err);
            }

            console.log('📝 Rejeição registrada para pendingId:', pendingId);

            res.json({ 
              success: true, 
              message: "Solicitação rejeitada com sucesso!"
            });
          }
        );
      }
    );
  });
});

// Rota para obter histórico de aprovações (admin)
app.get("/registration-history", requireMinRole("admin"), (req, res) => {
  const sql = `
    SELECT 
      ra.action,
      ra.processed_at,
      pr.name,
      pr.email,
      pr.username,
      u.username as admin_username
    FROM registration_approvals ra
    JOIN pending_registrations pr ON ra.pending_registration_id = pr.id
    JOIN users u ON ra.admin_id = u.id
    ORDER BY ra.processed_at DESC
    LIMIT 50
  `;

  db.all(sql, [], (err, rows) => {
    if (err) {
      console.error("Erro ao buscar histórico:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar histórico." });
    }
    res.json({ success: true, history: rows });
  });
});

// helper de permissões (hierarquia)
const roleOrder = { user: 0, admin: 1, dev: 2 };
function requireMinRole(minRole) {
  return (req, res, next) => {
    const user = req.session.user;
    if (!user) {
      console.log(`[AUTH] acesso negado - não autenticado para rota ${req.path}`);
      return res.status(401).json({ success: false, message: "Não autenticado" });
    }
    if ((roleOrder[user.role] ?? 0) < (roleOrder[minRole] ?? 0)) {
      console.log(`[AUTH] acesso negado - permissão insuficiente (${user.role}) para rota ${req.path}`);
      return res.status(403).json({ success: false, message: "Permissão negada" });
    }
    next();
  };
}

// Função auxiliar para gerar redirecionamento baseado em role e tema
function getThemeRedirect(role, theme) {
  if (role === "dev") return `/dev.html?theme=${theme}`;
  if (role === "admin") return `/admin.html?theme=${theme}`;
  return `/dashboard${theme}.html`;
}

// --- Routes ---

// Simple logger for requests (helps debug)
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  next();
});

// ---------- Autenticação ----------
app.post("/login", (req, res) => {
  const { username, password } = req.body;
  db.get("SELECT * FROM users WHERE username = ? AND password = ?", [username, password], (err, user) => {
    if (err) {
      console.error("Erro DB /login:", err);
      return res.status(500).json({ success: false, message: "Erro no servidor" });
    }
    if (!user) return res.status(401).json({ success: false, message: "Login inválido" });

    // salva sessão
    req.session.user = { 
      id: user.id, 
      username: user.username, 
      role: user.role,
      theme: user.theme || 'dark' // Adiciona o tema à sessão
    };

    // Redireciona baseado no tema do usuário
    const theme = user.theme || 'dark';
    
    if (user.role === "dev") {
      return res.json({ success: true, redirect: `/dev.html?theme=${theme}` });
    }
    if (user.role === "admin") {
      return res.json({ success: true, redirect: `/admin.html?theme=${theme}` });
    }
    
    // Para usuários normais, redireciona para o dashboard com o tema correto
    return res.json({ 
      success: true, 
      redirect: `/dashboard${theme}.html` 
    });
  });
});

// Rota para obter o tema atual do usuário
app.get("/user-theme", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  db.get("SELECT theme FROM users WHERE id = ?", [sessUser.id], (err, row) => {
    if (err) {
      console.error("Erro ao buscar tema:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar tema" });
    }
    res.json({ success: true, theme: row?.theme || 'dark' });
  });
});

// Rota para atualizar o tema do usuário
app.post("/update-theme", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  const { theme } = req.body;
  if (!theme || !['branco', 'escuro', 'dark'].includes(theme)) {
    return res.status(400).json({ success: false, message: "Tema inválido" });
  }

  db.run("UPDATE users SET theme = ? WHERE id = ?", [theme, sessUser.id], function(err) {
    if (err) {
      console.error("Erro ao atualizar tema:", err);
      return res.status(500).json({ success: false, message: "Erro ao atualizar tema" });
    }
    
    // Atualiza a sessão
    req.session.user.theme = theme;
    res.json({ 
      success: true, 
      message: "Tema atualizado com sucesso",
      redirect: getThemeRedirect(req.session.user.role, theme)
    });
  });
});

// Rotas para servir as páginas com tema correto
app.get("/dashboard", (req, res) => {
  if (!req.session.user) return res.redirect("/");
  
  const theme = req.session.user.theme || 'dark';
  res.redirect(`/dashboard${theme}.html`);
});

app.get("/aluno", (req, res) => {
  if (!req.session.user) return res.redirect("/");
  
  const theme = req.session.user.theme || 'dark';
  res.redirect(`/aluno${theme}.html`);
});

app.get("/desempenho", (req, res) => {
  if (!req.session.user) return res.redirect("/");
  
  const theme = req.session.user.theme || 'dark';
  res.redirect(`/desempenho${theme}.html`);
});

// rota para obter sessão atual
app.get("/me", (req, res) => {
  if (!req.session.user) return res.json({ logged: false });
  res.json({ logged: true, user: req.session.user });
});

// logout
app.post("/logout", (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
});

// ---------- Usuários (criar) ----------
app.post("/add-user", requireMinRole("admin"), (req, res) => {
  const { username, password, role } = req.body;
  if (!username || !password || !role) return res.status(400).json({ success: false, message: "Campos faltando" });

  db.run("INSERT INTO users (username, password, role) VALUES (?,?,?)", [username, password, role], function(err) {
    if (err) {
      if (err.message.includes("UNIQUE")) return res.json({ success: false, message: "Usuário já existe!" });
      console.error("Erro DB /add-user:", err);
      return res.status(500).json({ success: false, message: "Erro ao adicionar usuário" });
    }
    res.json({ success: true, message: "Usuário criado com sucesso!", id: this.lastID });
  });
});

// listar usuários (apenas dev) - rota separada se precisar
app.get("/users", requireMinRole("dev"), (req, res) => {
  db.all("SELECT id, username, role FROM users", (err, rows) => {
    if (err) {
      console.error("Erro DB /users:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar usuários" });
    }
    res.json({ success: true, users: rows });
  });
});

// Rota para listar usuários (admin e dev) — use esta no admin.html
app.get("/users-list", requireMinRole("admin"), (req, res) => {
  db.all("SELECT id, username, role FROM users ORDER BY username COLLATE NOCASE", (err, rows) => {
    if (err) {
      console.error("Erro DB /users-list:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar usuários" });
    }
    res.json({ success: true, users: rows });
  });
});

// rota aberta (APENAS para DEBUG local) — remova em produção ou proteja
app.get("/get-users", (req, res) => {
  db.all("SELECT id, username, role FROM users", [], (err, rows) => {
    if (err) {
      console.error("Erro DB /get-users:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar usuários" });
    }
    res.json({ success: true, users: rows });
  });
});

// editar/excluir usuário (dev)
app.put("/users/:id", requireMinRole("dev"), (req, res) => {
  const { id } = req.params;
  const { username, password, role } = req.body;
  
  let sql = "UPDATE users SET username = ?, role = ?";
  let params = [username, role];
  
  if (password && password.trim() !== '') {
    sql += ", password = ?";
    params.push(password);
  }
  
  sql += " WHERE id = ?";
  params.push(id);
  
  db.run(sql, params, function(err) {
    if (err) {
      console.error("Erro DB PUT /users/:id", err);
      return res.status(500).json({ success: false, message: "Erro ao atualizar" });
    }
    if (this.changes === 0) return res.status(404).json({ success: false, message: "Usuário não encontrado" });
    res.json({ success: true, message: "Usuário atualizado com sucesso" });
  });
});

app.delete("/users/:id", requireMinRole("dev"), (req, res) => {
  const { id } = req.params;
  db.run("DELETE FROM users WHERE id = ?", [id], function(err) {
    if (err) {
      console.error("Erro DB DELETE /users/:id", err);
      return res.status(500).json({ success: false, message: "Erro ao excluir usuário" });
    }
    if (this.changes === 0) return res.status(404).json({ success: false, message: "Usuário não encontrado" });
    res.json({ success: true, message: "Usuário excluído com sucesso" });
  });
});

// ---------- Registros de estudo ----------
app.post("/salvar-registro", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  const {
    semana, dia, materia,
    teoria = 0, exercicio = 0, correcao = 0, revisao = 0,
    tempo_liquido = 0, acertos = 0, total = 0, rendimento = 0,
    assuntos = "[]"
  } = req.body;

  const usuario_id = sessUser.id;

  db.run(
    `INSERT INTO registros_estudo (
      usuario_id, semana, dia, materia, teoria, exercicio, correcao, revisao, tempo_liquido,
      acertos, total, rendimento, assuntos, data_envio
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`,
    [
      usuario_id, semana, dia, materia, teoria, exercicio, correcao, revisao, tempo_liquido,
      acertos, total, rendimento, assuntos
    ],
    function(err) {
      if (err) {
        console.error("Erro DB /salvar-registro:", err);
        return res.status(500).json({ success: false, message: "Erro ao salvar registro." });
      }
      res.json({ success: true, message: "Registro salvo com sucesso!", id: this.lastID });
    }
  );
});

// buscar um registro (se existir) do usuário logado por semana/dia/materia
app.get("/registro", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  const { semana, dia, materia } = req.query;
  db.get(
    `SELECT * FROM registros_estudo
     WHERE usuario_id = ? AND semana = ? AND dia = ? AND materia = ?
     ORDER BY id DESC LIMIT 1`,
    [sessUser.id, semana, dia, materia],
    (err, row) => {
      if (err) {
        console.error("Erro DB /registro:", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar registro" });
      }
      return res.json({ success: true, registro: row || null });
    }
  );
});

// admin/dev: buscar todos registros de um usuário (visualização)
app.get("/registros/:usuarioId", requireMinRole("admin"), (req, res) => {
  const { usuarioId } = req.params;
  db.all("SELECT * FROM registros_estudo WHERE usuario_id = ? ORDER BY data_envio DESC", [usuarioId], (err, rows) => {
    if (err) {
      console.error("Erro DB /registros/:usuarioId", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar" });
    }
    res.json({ success: true, registros: rows });
  });
});

// ---------- DOWNLOAD / UPLOAD DB (apenas dev) ----------
const upload = multer({ dest: "uploads/" });

app.get("/download-db", requireMinRole("dev"), (req, res) => {
  const filePath = path.join(__dirname, "database.sqlite");
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ success: false, message: "Arquivo de banco de dados não encontrado" });
  }
  res.download(filePath, "database_backup.sqlite", (err) => {
    if (err) console.error("Erro no download:", err);
  });
});

app.post("/upload-db", requireMinRole("dev"), upload.single("dbfile"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "Nenhum arquivo enviado" });
  }

  const uploadedPath = req.file.path;
  const newDB = path.join(__dirname, "database.sqlite");

  try {
    // Cria diretório de backups se não existir
    const backupDir = path.join(__dirname, "backups");
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }
    
    // Faz backup do banco atual se existir
    if (fs.existsSync(newDB)) {
      const backupName = path.join(backupDir, `backup_${Date.now()}.sqlite`);
      fs.copyFileSync(newDB, backupName);
    }
    
    // Substitui o banco
    fs.copyFileSync(uploadedPath, newDB);
    fs.unlinkSync(uploadedPath);
    
    return res.json({ success: true, message: "Banco de dados substituído com sucesso! Backup criado." });
  } catch (err) {
    console.error("Erro ao substituir banco:", err);
    return res.status(500).json({ success: false, message: "Erro ao atualizar banco de dados." });
  }
});

// ========== METAS CORRIGIDAS ==========

// === Rota para buscar todas as metas do usuário (escritas + tempo) ===
app.get("/todas-metas", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  // Buscar metas escritas
  const queryMetasEscritas = `
    SELECT um.*, u.username as criado_por_username,
           COALESCE(mp.concluido, 0) as concluido
    FROM user_metas um 
    LEFT JOIN users u ON u.id = um.criado_por
    LEFT JOIN meta_progresso mp ON mp.meta_id = um.id AND mp.usuario_id = um.usuario_id
    WHERE um.usuario_id = ? 
    ORDER BY um.data_criacao DESC
  `;

  // Buscar metas de tempo
  const queryMetasTempo = `
    SELECT umt.*, 
           (SELECT COALESCE(SUM(tempo_liquido), 0) 
            FROM registros_estudo 
            WHERE usuario_id = umt.usuario_id 
            AND materia = umt.materia 
            AND semana = umt.semana) as tempo_realizado,
           u.username as criado_por_username
    FROM user_metas_tempo umt
    LEFT JOIN users u ON u.id = umt.criado_por
    WHERE umt.usuario_id = ? 
    ORDER BY umt.semana DESC, umt.materia
  `;

  db.all(queryMetasEscritas, [sessUser.id], (err, metasEscritas) => {
    if (err) {
      console.error("Erro DB /todas-metas (escritas):", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar metas escritas" });
    }

    db.all(queryMetasTempo, [sessUser.id], (err, metasTempo) => {
      if (err) {
        console.error("Erro DB /todas-metas (tempo):", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar metas de tempo" });
      }

      res.json({ 
        success: true, 
        metas: {
          escritas: metasEscritas || [],
          tempo: metasTempo || []
        }
      });
    });
  });
});

// === Definir meta para um usuário (apenas admin) ===
app.post("/set-meta", requireMinRole("admin"), (req, res) => {
  const { usuarioId, meta_valor, descricao } = req.body;
  if (!usuarioId || meta_valor === undefined) {
    return res.status(400).json({ success: false, message: "UsuarioId e meta_valor são obrigatórios" });
  }

  const criado_por = req.session.user.id;
  const sql = `INSERT INTO user_metas (usuario_id, meta_valor, descricao, criado_por, data_criacao)
               VALUES (?, ?, ?, ?, datetime('now'))`;

  db.run(sql, [usuarioId, meta_valor, descricao || null, criado_por], function(err) {
    if (err) {
      console.error("Erro DB /set-meta:", err);
      return res.status(500).json({ success: false, message: "Erro ao salvar meta" });
    }
    res.json({ success: true, message: "Meta definida com sucesso", id: this.lastID });
  });
});

// === Pegar meta atual do usuário logado ===
app.get("/my-meta", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  // Busca a meta mais recente (sem filtro de tempo)
  db.get(
    `SELECT um.*, u.username as criado_por_username 
     FROM user_metas um 
     LEFT JOIN users u ON u.id = um.criado_por 
     WHERE um.usuario_id = ? 
     ORDER BY um.data_criacao DESC LIMIT 1`,
    [sessUser.id],
    (err, row) => {
      if (err) {
        console.error("Erro DB /my-meta:", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar meta" });
      }
      res.json({ success: true, meta: row || null });
    }
  );
});

// === Pegar todas as metas ativas do usuário logado ===
app.get("/minhas-metas-ativas", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  // Busca todas as metas (sem filtro de tempo)
  db.all(
    `SELECT um.*, u.username as criado_por_username,
            COALESCE(mp.concluido, 0) as concluido
     FROM user_metas um 
     LEFT JOIN users u ON u.id = um.criado_por
     LEFT JOIN meta_progresso mp ON mp.meta_id = um.id AND mp.usuario_id = um.usuario_id
     WHERE um.usuario_id = ? 
     ORDER BY um.data_criacao DESC`,
    [sessUser.id],
    (err, rows) => {
      if (err) {
        console.error("Erro DB /minhas-metas-ativas:", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar metas" });
      }
      res.json({ success: true, metas: rows || [] });
    }
  );
});

// === Pegar todas as metas de um usuário (admin) - histórico ===
app.get("/user-metas/:usuarioId", requireMinRole("admin"), (req, res) => {
  const { usuarioId } = req.params;
  
  db.all(
    `SELECT m.*, u.username as criado_por_username
     FROM user_metas m 
     LEFT JOIN users u ON u.id = m.criado_por 
     WHERE m.usuario_id = ? 
     ORDER BY m.data_criacao DESC`,
    [usuarioId],
    (err, rows) => {
      if (err) {
        console.error("Erro DB /user-metas/:usuarioId:", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar metas" });
      }
      res.json({ success: true, metas: rows });
    }
  );
});

// ---------- Metas de Tempo Corrigidas ----------

// Definir meta de tempo por matéria
app.post("/set-meta-tempo", requireMinRole("admin"), (req, res) => {
  const { usuarioId, materia, semana, meta_tempo } = req.body;
  if (!usuarioId || !materia || !semana || meta_tempo === undefined) {
    return res.status(400).json({ success: false, message: "Campos obrigatórios: usuarioId, materia, semana, meta_tempo" });
  }

  const criado_por = req.session.user.id;
  
  // Primeiro verifica se já existe meta para essa matéria/semana
  db.get(
    `SELECT id FROM user_metas_tempo WHERE usuario_id = ? AND materia = ? AND semana = ?`,
    [usuarioId, materia, semana],
    (err, row) => {
      if (err) {
        console.error("Erro DB /set-meta-tempo (verificação):", err);
        return res.status(500).json({ success: false, message: "Erro ao verificar meta existente" });
      }
      
      if (row) {
        // Atualiza meta existente
        db.run(
          `UPDATE user_metas_tempo SET meta_tempo = ?, criado_por = ?, data_criacao = datetime('now') 
           WHERE id = ?`,
          [meta_tempo, criado_por, row.id],
          function(err) {
            if (err) {
              console.error("Erro DB /set-meta-tempo (atualização):", err);
              return res.status(500).json({ success: false, message: "Erro ao atualizar meta de tempo" });
            }
            res.json({ success: true, message: "Meta de tempo atualizada com sucesso", id: row.id });
          }
        );
      } else {
        // Cria nova meta
        const sql = `INSERT INTO user_metas_tempo (usuario_id, materia, semana, meta_tempo, criado_por, data_criacao)
                     VALUES (?, ?, ?, ?, ?, datetime('now'))`;

        db.run(sql, [usuarioId, materia, semana, meta_tempo, criado_por], function(err) {
          if (err) {
            console.error("Erro DB /set-meta-tempo (inserção):", err);
            return res.status(500).json({ success: false, message: "Erro ao salvar meta de tempo" });
          }
          res.json({ success: true, message: "Meta de tempo definida com sucesso", id: this.lastID });
        });
      }
    }
  );
});

// Excluir meta geral
app.delete("/delete-meta/:id", requireMinRole("admin"), (req, res) => {
  const { id } = req.params;
  db.run("DELETE FROM user_metas WHERE id = ?", [id], function(err) {
    if (err) {
      console.error("Erro DB DELETE /delete-meta/:id", err);
      return res.status(500).json({ success: false, message: "Erro ao excluir meta" });
    }
    if (this.changes === 0) return res.status(404).json({ success: false, message: "Meta não encontrada" });
    res.json({ success: true, message: "Meta excluída com sucesso" });
  });
});

// Excluir meta de tempo
app.delete("/delete-meta-tempo/:id", requireMinRole("admin"), (req, res) => {
  const { id } = req.params;
  db.run("DELETE FROM user_metas_tempo WHERE id = ?", [id], function(err) {
    if (err) {
      console.error("Erro DB DELETE /delete-meta-tempo/:id", err);
      return res.status(500).json({ success: false, message: "Erro ao excluir meta de tempo" });
    }
    if (this.changes === 0) return res.status(404).json({ success: false, message: "Meta de tempo não encontrada" });
    res.json({ success: true, message: "Meta de tempo excluída com sucesso" });
  });
});

// Marcar progresso da meta
app.post("/marcar-progresso-meta", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  const { meta_id, concluido } = req.body;
  
  db.run(
    `INSERT OR REPLACE INTO meta_progresso (usuario_id, meta_id, concluido, data_conclusao)
     VALUES (?, ?, ?, datetime('now'))`,
    [sessUser.id, meta_id, concluido ? 1 : 0],
    function(err) {
      if (err) {
        console.error("Erro DB /marcar-progresso-meta:", err);
        return res.status(500).json({ success: false, message: "Erro ao salvar progresso" });
      }
      res.json({ success: true, message: "Progresso salvo com sucesso" });
    }
  );
});

// Buscar metas de tempo do usuário
app.get("/minhas-metas-tempo", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  db.all(
    `SELECT umt.*, 
            (SELECT COALESCE(SUM(tempo_liquido), 0) 
             FROM registros_estudo 
             WHERE usuario_id = umt.usuario_id 
             AND materia = umt.materia 
             AND semana = umt.semana) as tempo_realizado,
            u.username as criado_por_username
     FROM user_metas_tempo umt
     LEFT JOIN users u ON u.id = umt.criado_por
     WHERE umt.usuario_id = ? 
     ORDER BY umt.semana DESC, umt.materia`,
    [sessUser.id],
    (err, rows) => {
      if (err) {
        console.error("Erro DB /minhas-metas-tempo:", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar metas de tempo" });
      }
      res.json({ success: true, metas: rows || [] });
    }
  );
});

// Buscar progresso das metas do usuário
app.get("/meu-progresso-metas", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  db.all(
    `SELECT meta_id, concluido, data_conclusao 
     FROM meta_progresso 
     WHERE usuario_id = ?`,
    [sessUser.id],
    (err, rows) => {
      if (err) {
        console.error("Erro DB /meu-progresso-metas:", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar progresso" });
      }
      res.json({ success: true, progresso: rows || [] });
    }
  );
});

// Admin: buscar metas de tempo de um usuário
app.get("/user-metas-tempo/:usuarioId", requireMinRole("admin"), (req, res) => {
  const { usuarioId } = req.params;
  
  db.all(
    `SELECT umt.*, u.username as criado_por_username
     FROM user_metas_tempo umt
     LEFT JOIN users u ON u.id = umt.criado_por
     WHERE umt.usuario_id = ? 
     ORDER BY umt.semana DESC, umt.materia`,
    [usuarioId],
    (err, rows) => {
      if (err) {
        console.error("Erro DB /user-metas-tempo/:usuarioId:", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar metas de tempo" });
      }
      res.json({ success: true, metas: rows || [] });
    }
  );
});

// Rota para obter todos os registros do usuário logado
app.get("/meus-registros", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  db.all("SELECT * FROM registros_estudo WHERE usuario_id = ? ORDER BY semana, dia, materia", [sessUser.id], (err, rows) => {
    if (err) {
      console.error("Erro DB /meus-registros:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar registros" });
    }
    res.json({ success: true, registros: rows });
  });
});

// ---------- Simulados ----------

// Salvar simulado
app.post("/salvar-simulado", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  const { nome_simulado, linguagens, humanas, exatas, natureza } = req.body;

  console.log('Recebendo simulado:', { nome_simulado, linguagens, humanas, exatas, natureza });

  const usuario_id = sessUser.id;

  db.run(
    `INSERT INTO simulados (usuario_id, nome_simulado, linguagens, humanas, exatas, natureza, data_envio)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`,
    [usuario_id, nome_simulado, linguagens, humanas, exatas, natureza],
    function(err) {
      if (err) {
        console.error("Erro DB /salvar-simulado:", err);
        return res.status(500).json({ success: false, message: "Erro ao salvar simulado." });
      }
      console.log('Simulado salvo com ID:', this.lastID);
      res.json({ success: true, message: "Simulado salvo com sucesso!" });
    }
  );
});

// Buscar simulados do usuário logado
app.get("/meus-simulados", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  db.all("SELECT * FROM simulados WHERE usuario_id = ? ORDER BY data_envio DESC", [sessUser.id], (err, rows) => {
    if (err) {
      console.error("Erro DB /meus-simulados:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar simulados" });
    }
    res.json({ success: true, simulados: rows });
  });
});

// Admin: buscar todos simulados de um usuário
app.get("/simulados/:usuarioId", requireMinRole("admin"), (req, res) => {
  const { usuarioId } = req.params;
  db.all("SELECT s.*, u.username FROM simulados s JOIN users u ON s.usuario_id = u.id WHERE s.usuario_id = ? ORDER BY s.data_envio DESC", [usuarioId], (err, rows) => {
    if (err) {
      console.error("Erro DB /simulados/:usuarioId", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar simulados" });
    }
    res.json({ success: true, simulados: rows });
  });
});

// Função para verificar e limpar metas expiradas
function limparMetasExpiradas() {
  const sql = `DELETE FROM user_metas WHERE datetime(data_criacao) < datetime('now', '-30 days')`;
  db.run(sql, (err) => {
    if (err) console.error("Erro ao limpar metas expiradas:", err);
  });
}

// Executa a limpeza a cada hora (opcional)
setInterval(limparMetasExpiradas, 60 * 60 * 1000);

// Rota padrão para servir o index.html para qualquer rota não definida
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// Inicia servidor (depois de todas as rotas)
app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nEncerrando servidor...');
  db.close((err) => {
    if (err) {
      console.error(err.message);
    }
    console.log('Conexão com o banco de dados fechada.');
    process.exit(0);
  });
});
// ========== ROTA PARA EXCLUIR REGISTRO DE ESTUDO ==========
app.delete("/registro/:id", requireMinRole("admin"), (req, res) => {
  const { id } = req.params;

  db.run("DELETE FROM registros_estudo WHERE id = ?", [id], function(err) {
    if (err) {
      console.error("Erro DB DELETE /registro/:id", err);
      return res.status(500).json({ success: false, message: "Erro ao excluir registro" });
    }
    if (this.changes === 0) {
      return res.status(404).json({ success: false, message: "Registro não encontrado" });
    }
    res.json({ success: true, message: "Registro excluído com sucesso" });
  });
});