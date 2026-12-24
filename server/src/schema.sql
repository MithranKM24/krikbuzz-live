CREATE TABLE IF NOT EXISTS users (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name          text NOT NULL,
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- One row per match. Locking it is what puts balls and predictions in order.
CREATE TABLE IF NOT EXISTS matches (
  id           text PRIMARY KEY,
  last_seq     int NOT NULL DEFAULT 0,
  last_ball_at timestamptz,
  next_ball_at timestamptz NOT NULL DEFAULT now(),
  state        jsonb NOT NULL,
  open_loop    int NOT NULL,
  open_innings smallint NOT NULL,
  open_over    smallint NOT NULL
);

-- AI lines, one or more versions for each set of ball facts.
CREATE TABLE IF NOT EXISTS commentary_lines (
  id      int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  innings smallint NOT NULL,
  batter  smallint NOT NULL,
  bowler  smallint NOT NULL,
  result  text NOT NULL,
  version smallint NOT NULL,
  line    text NOT NULL,
  model   text NOT NULL,
  UNIQUE (innings, batter, bowler, result, version)
);

-- Columns run from widest to narrowest to avoid padding: this table reaches about 1.6 million rows.
CREATE TABLE IF NOT EXISTS balls (
  bowled_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  seq         int NOT NULL,
  loop        int NOT NULL,
  line_id     int REFERENCES commentary_lines, -- not used any more. Kept so that an older version of the app still runs on this database
  innings     smallint NOT NULL,
  over        smallint NOT NULL,
  ball        smallint NOT NULL,
  striker     smallint NOT NULL,
  non_striker smallint NOT NULL,
  bowler      smallint NOT NULL,
  runs        smallint NOT NULL,
  score       smallint NOT NULL,
  wickets     smallint NOT NULL,
  result      text NOT NULL,
  match_id    text NOT NULL REFERENCES matches,
  PRIMARY KEY (match_id, seq)
);
-- What was shown for the ball. It is saved with the ball, so no later change to the sentences or the code can change history.
-- Both are NULL for balls bowled before these columns existed: those show a template.
ALTER TABLE balls
  ADD COLUMN IF NOT EXISTS sentence_id int REFERENCES commentary_lines, -- the AI line the words come from. NULL means a template
  ADD COLUMN IF NOT EXISTS text text;

CREATE TABLE IF NOT EXISTS predictions (
  match_id   text NOT NULL REFERENCES matches,
  loop       int NOT NULL,
  innings    smallint NOT NULL,
  over       smallint NOT NULL,
  user_id    int NOT NULL REFERENCES users,
  bucket     text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scored', 'void')),
  points     smallint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, loop, innings, over, user_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id     text NOT NULL REFERENCES matches,
  user_id      int NOT NULL REFERENCES users,
  text         text NOT NULL,
  moderated_by text NOT NULL, -- the AI model that approved it, so nothing unchecked can be saved
  created_at   timestamptz NOT NULL DEFAULT now()
);
