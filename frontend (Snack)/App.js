import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  Image,
  StyleSheet,
  ActivityIndicator,
  SafeAreaView,
  StatusBar,
  Platform,
} from 'react-native';


const USE_MOCK = false;


const API_URL = 'https://expert-zebra-r77px547p9jv3p447-3000.app.github.dev';

// Rotas reais do backend
const ROUTES = {
  login: '/auth/login', // POST {email, password} -> {token, user}
  musics: '/music?limit=200', // GET -> [music]   (sem artist_name/album_title)
  artists: '/artists?limit=200', // GET -> [{id, name}]
  albums: '/albums?limit=200', // GET -> [{id, title}]
  favorites: '/favorites', // GET -> [{id_music, music_name}] | POST {id_music}
  favorite: (id) => `/favorites/${id}`, // DELETE remove (responde 204 sem corpo)
  history: '/music-history', // POST {id_music}
};

const MOCK = {
  musics: [
    { id: 1, name: 'Camomila', duration_seconds: 203, id_album: 1, genre: 'Trap', id_artist: 1, cover_url: null },
    { id: 2, name: 'Baby', duration_seconds: 214, id_album: 2, genre: 'Pop', id_artist: 2, cover_url: null },
    { id: 3, name: 'Sinto tudo, sinto nada', duration_seconds: 180, id_album: 3, genre: 'Indie', id_artist: 3, cover_url: null },
  ],
  artists: [
    { id: 1, name: 'Rodrigo Zin' },
    { id: 2, name: 'Justin Bieber' },
    { id: 3, name: 'Boca Elétrica' },
  ],
  albums: [
    { id: 1, title: 'Invasor' },
    { id: 2, title: 'My World 2.0' },
    { id: 3, title: 'Sinto Tudo, Sinto Nada' },
  ],
  favs: [1],
};

const mockRequest = async (path, { method = 'GET', body } = {}) => {
  await new Promise((r) => setTimeout(r, 300));
  if (path === ROUTES.login) {
    return { token: 'mock-token', user: { id: 1, name: 'Artur', email: body.email } };
  }
  if (path === ROUTES.musics) return MOCK.musics;
  if (path === ROUTES.artists) return MOCK.artists;
  if (path === ROUTES.albums) return MOCK.albums;
  if (path === ROUTES.favorites && method === 'GET') {
    return MOCK.favs.map((id) => ({ id_music: id, music_name: MOCK.musics.find((m) => m.id === id)?.name }));
  }
  if (path === ROUTES.favorites && method === 'POST') {
    MOCK.favs = [...new Set([...MOCK.favs, Number(body.id_music)])];
    return { id_user: 1, id_music: body.id_music };
  }
  if (path.startsWith(ROUTES.favorites + '/') && method === 'DELETE') {
    const id = Number(path.split('/').pop());
    MOCK.favs = MOCK.favs.filter((x) => x !== id);
    return null;
  }
  if (path === ROUTES.history) return { ok: true };
  throw new Error('Rota mock não encontrada: ' + path);
};

/* =====================================================
   CAMADA DE API
   ===================================================== */
// Erro com status HTTP, para o app saber quando o token expirou (401)
class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const request = async (path, { method = 'GET', body, token } = {}) => {
  if (USE_MOCK) return mockRequest(path, { method, body });

  const url = API_URL + path;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new ApiError(`Não conectou em ${url}\n(${e.message})`, 0);
  }

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (_) {
    data = text;
  }

  // Porta do Codespace "Private" devolve uma página HTML de login do GitHub
  if (typeof data === 'string' && data.trim().startsWith('<')) {
    throw new ApiError(
      'O servidor devolveu HTML em vez de JSON.\nNo Codespace, deixe a porta 3000 com visibilidade "Public" e confirme que o backend está rodando (npm run dev).',
      res.status
    );
  }
  if (!res.ok) {
    const msg = (data && (data.error || data.message)) || `HTTP ${res.status}`;
    throw new ApiError(`${method} ${path} -> ${msg}`, res.status);
  }
  return data;
};

// aceita tanto [..] quanto {data: [..]} / {musics: [..]}
const toList = (d) => (Array.isArray(d) ? d : d?.data || d?.musics || d?.results || []);

// Backend devolve só id_artist/id_album: junta com /artists e /albums para ter os nomes
const enrich = (musics, artists, albums) => {
  const artistById = Object.fromEntries(artists.map((a) => [a.id, a.name]));
  const albumById = Object.fromEntries(albums.map((a) => [a.id, a.title]));
  return musics.map((m) => ({
    ...m,
    artist_name: artistById[m.id_artist] || '',
    album_title: albumById[m.id_album] || '',
  }));
};

// Backend não tem /search: a busca é feita aqui, sobre as músicas já carregadas
const normalize = (t) =>
  String(t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const filterMusics = (musics, q) => {
  const term = normalize(q.trim());
  if (!term) return [];
  return musics.filter((m) =>
    [m.name, m.artist_name, m.album_title, m.genre].some((f) => normalize(f).includes(term))
  );
};

// cover_url vem do backend como '/covers/x.jpg'
const coverUrl = (item) => {
  if (USE_MOCK) return null; // sem imagens no mock
  const c = item.cover_url || item.cover;
  if (!c) return null;
  if (c.startsWith('http')) return c;
  // fallback p/ formato do seed: 'backend/covers/x.jpg' -> '/covers/x.jpg'
  const file = c.split('/').pop();
  return `${API_URL}/covers/${file}`;
};

const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/* =====================================================
   TELAS
   ===================================================== */
function Login({ onLogin }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
 
  const submit = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await request(ROUTES.login, { method: 'POST', body: { email, password } });
      onLogin({ token: data.token, user: data.user });
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };
 
  return (
    <View style={s.center}>
      <Text style={s.logo}> Listen To</Text>
      <Text style={s.badge}> </Text>
      <TextInput
        style={s.input}
        placeholder="Email"
        placeholderTextColor="#888"
        autoCapitalize="none"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
      />
      <TextInput
        style={s.input}
        placeholder="Senha"
        placeholderTextColor="#888"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />
      {!!error && <Text style={s.error}>{error}</Text>}
      <TouchableOpacity style={s.btn} onPress={submit} disabled={loading}>
        {loading ? <ActivityIndicator color="#000" /> : <Text style={s.btnText}>Entrar</Text>}
      </TouchableOpacity>
    </View>
  );
}
 
function MusicRow({ item, isFav, onToggleFav, onPlay, playing }) {
  const img = coverUrl(item);
  return (
    <TouchableOpacity style={[s.row, playing && s.rowPlaying]} onPress={() => onPlay(item)}>
      {img ? (
        <Image source={{ uri: img }} style={s.cover} />
      ) : (
        <View style={[s.cover, s.coverEmpty]}>
          <Text style={{ fontSize: 22 }}>🎶</Text>
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={s.title} numberOfLines={1}>{item.name}</Text>
        <Text style={s.sub} numberOfLines={1}>
          {[item.artist_name || item.artist, item.genre, fmt(item.duration_seconds)].filter(Boolean).join(' • ')}
        </Text>
      </View>
      <TouchableOpacity onPress={() => onToggleFav(item)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
        <Text style={{ fontSize: 24 }}>{isFav ? '❤️' : '🤍'}</Text>
      </TouchableOpacity>
    </TouchableOpacity>
  );
}
 
function Home({ session, onLogout }) {
  const { token, user } = session;
  const [tab, setTab] = useState('musics'); // musics | search | favorites
  const [musics, setMusics] = useState([]);
  const [favIds, setFavIds] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(null);

  // Token expirado/inválido -> volta pro login
  const handleError = useCallback(
    (e) => {
      if (e.status === 401) return onLogout();
      setError(e.message);
    },
    [onLogout]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [m, ar, al, f] = await Promise.all([
        request(ROUTES.musics, { token }),
        request(ROUTES.artists, { token }),
        request(ROUTES.albums, { token }),
        request(ROUTES.favorites, { token }),
      ]);
      setMusics(enrich(toList(m), toList(ar), toList(al)));
      setFavIds(toList(f).map((x) => x.id_music));
    } catch (e) {
      handleError(e);
    } finally {
      setLoading(false);
    }
  }, [token, handleError]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const favorites = musics.filter((m) => favIds.includes(m.id));
  const results = filterMusics(musics, query); // busca ao digitar

  const toggleFav = async (music) => {
    const isFav = favIds.includes(music.id);
    try {
      if (isFav) {
        await request(ROUTES.favorite(music.id), { method: 'DELETE', token });
      } else {
        await request(ROUTES.favorites, { method: 'POST', body: { id_music: music.id }, token });
      }
      setFavIds((prev) => (isFav ? prev.filter((id) => id !== music.id) : [...prev, music.id]));
    } catch (e) {
      handleError(e);
    }
  };

  const play = async (music) => {
    setPlaying(music);
    try {
      await request(ROUTES.history, { method: 'POST', body: { id_music: music.id }, token });
    } catch (e) {
      handleError(e);
    }
  };

  const data = tab === 'musics' ? musics : tab === 'favorites' ? favorites : results;

  return (
    <View style={{ flex: 1 }}>
      <View style={s.header}>
        <Text style={s.headerTitle}>Olá, {user?.name || 'usuário'} 👋</Text>
        <TouchableOpacity onPress={onLogout}>
          <Text style={s.link}>Sair</Text>
        </TouchableOpacity>
      </View>

      <View style={s.tabs}>
        {[
          ['musics', 'Músicas'],
          ['search', 'Buscar'],
          ['favorites', 'Favoritas'],
        ].map(([key, label]) => (
          <TouchableOpacity key={key} style={[s.tab, tab === key && s.tabActive]} onPress={() => setTab(key)}>
            <Text style={[s.tabText, tab === key && s.tabTextActive]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {tab === 'search' && (
        <View style={s.searchBar}>
          <TextInput
            style={[s.input, { flex: 1, marginBottom: 0 }]}
            placeholder="Buscar música, artista ou álbum..."
            placeholderTextColor="#888"
            value={query}
            onChangeText={setQuery}
            returnKeyType="search"
            autoCapitalize="none"
          />
        </View>
      )}

      {!!error && (
        <TouchableOpacity onPress={() => setError('')}>
          <Text style={s.error}>{error}{'\n'}(toque pra fechar)</Text>
        </TouchableOpacity>
      )}

      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color="#1db954" size="large" />
      ) : (
        <FlatList
          data={data}
          keyExtractor={(i) => String(i.id)}
          refreshing={loading}
          onRefresh={loadAll}
          ListEmptyComponent={
            <Text style={s.empty}>
              {tab === 'search' && !query.trim() ? 'Digite para buscar.' : 'Nada por aqui ainda.'}
            </Text>
          }
          renderItem={({ item }) => (
            <MusicRow
              item={item}
              isFav={favIds.includes(item.id)}
              onToggleFav={toggleFav}
              onPlay={play}
              playing={playing?.id === item.id}
            />
          )}
        />
      )}

      {playing && (
        <View style={s.player}>
          <Text style={s.title} numberOfLines={1}>▶ {playing.name}</Text>
          <Text style={s.sub}>Registrado no histórico</Text>
        </View>
      )}
    </View>
  );
}

/* =====================================================
   APP
   ===================================================== */
export default function App() {
  const [session, setSession] = useState(null);
 
  return (
    <SafeAreaView style={s.container}>
      <StatusBar barStyle="light-content" />
      {session ? (
        <Home session={session} onLogout={() => setSession(null)} />
      ) : (
        <Login onLogin={setSession} />
      )}
    </SafeAreaView>
  );
}
 
/* =====================================================
   ESTILOS
   ===================================================== */
const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#121212', paddingTop: Platform.OS === 'android' ? 30 : 0 },
  center: { flex: 1, justifyContent: 'center', padding: 24 },
  logo: { color: '#fff', fontSize: 32, fontWeight: 'bold', textAlign: 'center' },
  badge: { color: '#1db954', textAlign: 'center', marginBottom: 24, marginTop: 4, fontSize: 12 },
  input: { backgroundColor: '#242424', color: '#fff', padding: 12, borderRadius: 8, marginBottom: 12 },
  btn: { backgroundColor: '#1db954', padding: 14, borderRadius: 24, alignItems: 'center', marginTop: 4 },
  btnText: { color: '#000', fontWeight: 'bold' },
  error: { color: '#ff6b6b', padding: 12, textAlign: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16 },
  headerTitle: { color: '#fff', fontSize: 20, fontWeight: 'bold' },
  link: { color: '#1db954' },
  tabs: { flexDirection: 'row', paddingHorizontal: 12, marginBottom: 8 },
  tab: { paddingVertical: 8, paddingHorizontal: 16, borderRadius: 16, marginRight: 8, backgroundColor: '#242424' },
  tabActive: { backgroundColor: '#1db954' },
  tabText: { color: '#ccc' },
  tabTextActive: { color: '#000', fontWeight: 'bold' },
  searchBar: { flexDirection: 'row', paddingHorizontal: 12, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 12 },
  rowPlaying: { backgroundColor: '#1e1e1e' },
  cover: { width: 52, height: 52, borderRadius: 6 },
  coverEmpty: { backgroundColor: '#333', alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontSize: 16, fontWeight: '600' },
  sub: { color: '#999', fontSize: 13, marginTop: 2 },
  empty: { color: '#777', textAlign: 'center', marginTop: 40 },
  player: { backgroundColor: '#282828', padding: 14, borderTopWidth: 1, borderTopColor: '#333' },
});