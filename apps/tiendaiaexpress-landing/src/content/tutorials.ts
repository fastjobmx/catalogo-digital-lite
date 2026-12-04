// The 12 how-to videos for store owners (page /tutoriales). Recorded on 2026-12-04 on a local copy of the panel
// with a fictional store («Paso Firme»). The videos are 720p copies served from the site itself
// (public/videos/tutoriales/, not in git: see README «Tutoriales»); the posters are bundled assets.
import p01 from '../assets/tutoriales/tutorial-01.webp'
import p02 from '../assets/tutoriales/tutorial-02.webp'
import p03 from '../assets/tutoriales/tutorial-03.webp'
import p04 from '../assets/tutoriales/tutorial-04.webp'
import p05 from '../assets/tutoriales/tutorial-05.webp'
import p06 from '../assets/tutoriales/tutorial-06.webp'
import p07 from '../assets/tutoriales/tutorial-07.webp'
import p08 from '../assets/tutoriales/tutorial-08.webp'
import p09 from '../assets/tutoriales/tutorial-09.webp'
import p10 from '../assets/tutoriales/tutorial-10.webp'
import p11 from '../assets/tutoriales/tutorial-11.webp'
import p12 from '../assets/tutoriales/tutorial-12.webp'
import q00d from '../assets/tutoriales/tutorial-00-escritorio.webp'
import q00m from '../assets/tutoriales/tutorial-00-movil.webp'

export type Tutorial = { n: string; title: string; summary: string; seconds: number; file: string; poster: string }

/** Folder of the video files in dist/ (and in public/). */
export const TUTORIAL_DIR = '/videos/tutoriales'

export const tutorials: Tutorial[] = [
  { n: '01', title: 'Entra a tu panel', seconds: 85.8, file: 'tutorial_01_entra_a_tu_panel.mp4', poster: p01,
    summary: 'Tu panel está en la dirección de tu tienda terminada en /admin. Cómo entrar y qué hay en cada opción del menú.' },
  { n: '02', title: 'Sube tu primer producto', seconds: 113, file: 'tutorial_02_sube_tu_primer_producto.mp4', poster: p02,
    summary: 'Datos, precio sin puntos, tallas con su stock, fotos cuadradas, destacado y Guardar.' },
  { n: '03', title: 'Tallas y stock sin enredos', seconds: 69.7, file: 'tutorial_03_tallas_y_stock.mp4', poster: p03,
    summary: 'Cada talla tiene su propio stock: baja cuando confirmas un pedido y vuelve si lo cancelas. Cómo corregirlo en Inventario.' },
  { n: '04', title: 'Editar y archivar', seconds: 65, file: 'tutorial_04_editar_y_archivar.mp4', poster: p04,
    summary: 'Cambia un producto cuando quieras. Si se te acaba, archívalo: sale de tu tienda pero no se pierde.' },
  { n: '05', title: 'Los datos de tu tienda', seconds: 78.3, file: 'tutorial_05_datos_de_tu_tienda.mp4', poster: p05,
    summary: 'Tu WhatsApp, tus redes y tus datos al día, sin tocar código. El WhatsApp va con código de país: ahí te llegan los pedidos.' },
  { n: '06', title: 'Cambia el look de tu tienda', seconds: 104.4, file: 'tutorial_06_cambia_el_look.mp4', poster: p06,
    summary: '14 estilos, paletas desde tu logo y vista previa. Tu tienda no cambia hasta que tocas Guardar apariencia.' },
  { n: '07', title: 'Así te llegan los pedidos', seconds: 98, file: 'tutorial_07_asi_llegan_los_pedidos.mp4', poster: p07,
    summary: 'Tu cliente pide desde la tienda y el pedido te llega por WhatsApp. En Pedidos lo encuentras con todos sus datos.' },
  { n: '08', title: 'Tu tienda desde Telegram', seconds: 93.8, file: 'tutorial_08_tu_tienda_desde_telegram.mp4', poster: p08,
    summary: 'Sube un producto mandando fotos por chat. El asistente propone nombre y descripción, y no guarda nada sin tu OK.' },
  { n: '09', title: 'Cuatro consejos para tu tienda', seconds: 60.7, file: 'tutorial_09_cuatro_consejos.mp4', poster: p09,
    summary: 'Fotos cuadradas, textos concretos, el Resumen cada mañana y tu contraseña cambiada antes de compartir tu tienda.' },
  { n: '10', title: 'Ordena tu tienda con categorías', seconds: 76.3, file: 'tutorial_10_ordena_con_categorias.mp4', poster: p10,
    summary: 'Crea tus categorías, llénalas desde cada producto y desactiva las que ya no uses: tus productos no se borran.' },
  { n: '11', title: 'De pendiente a entregado', seconds: 112, file: 'tutorial_11_de_pendiente_a_entregado.mp4', poster: p11,
    summary: 'Confirma, prepara, despacha y entrega cada pedido. Al confirmar se descuentan las unidades; si cancelas, vuelven a tu inventario.' },
  { n: '12', title: 'Sube muchos productos de una vez', seconds: 117, file: 'tutorial_12_sube_muchos_productos.mp4', poster: p12,
    summary: 'Importa tu lista en Excel, CSV o PDF y revisa la vista previa antes de guardar. O crea hasta doce productos a la vez desde fotos.' },
]

/** Video 00, for owners who just started the 14-day free trial: one voice, two cuts (16:9 for a computer, 9:16 for a phone).
 *  Recorded on 2026-12-04 on the local copy with a fictional trial store («Calzado Aurora»). Shown apart from the series. */
export const quickStart = {
  n: '00',
  title: 'Inicio rápido: tu prueba gratis de 14 días',
  seconds: 115.1,
  summary: 'Crea tu cuenta, confirma tu correo y crea tu contraseña. Luego completa los 8 pasos de «Deja tu tienda lista para vender» y, si quieres seguir, activa tu plan sin perder nada.',
  desktop: { file: 'tutorial_00_inicio_rapido_escritorio.mp4', poster: q00d },
  mobile: { file: 'tutorial_00_inicio_rapido_movil.mp4', poster: q00m },
}

/** «1:26» */
export const clock = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`

/** Whole series, rounded to minutes. */
export const totalMinutes = Math.round(tutorials.reduce((t, v) => t + v.seconds, 0) / 60)
