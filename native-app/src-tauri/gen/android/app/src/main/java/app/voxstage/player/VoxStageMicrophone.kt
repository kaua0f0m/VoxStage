package app.voxstage.player

import android.Manifest
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.os.Build
import android.os.SystemClock
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.app.ActivityCompat
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs
import kotlin.math.tanh

/**
 * Foreground-only microphone. One low-latency capture feeds two optional consumers:
 *  - scoring frames for the web UI (16 kHz PCM packets, same format as before);
 *  - "Retorno de voz": the singer's voice played back through the speakers or
 *    wired headphones with echo/reverb. Nothing is recorded or sent anywhere.
 */
object VoxStageMicrophone {
  private const val PERMISSION = 4203
  private const val RATE = 48000
  private val generation = AtomicInteger()
  @Volatile private var activity: MainActivity? = null
  @Volatile private var webView: WebView? = null
  @Volatile private var recorder: AudioRecord? = null
  @Volatile private var running = false
  // Consumers
  @Volatile private var captureId: String? = null
  @Volatile private var pendingCapture: String? = null
  @Volatile private var monitorEnabled = false
  // Voice return settings (same meaning as vocal-fx.js by willzmkv).
  @Volatile private var monitorVolume = 1.0f
  @Volatile private var monitorReverb = 0.35f
  @Volatile private var monitorDelay = 0.16f
  @Volatile private var monitorPresenceDb = 3.5f

  fun attach(host: MainActivity, view: WebView) { activity=host;webView=view;view.addJavascriptInterface(Bridge(),"VoxStageNativeMic") }

  private fun emit(id: String, type: String, extra: JSONObject = JSONObject(), captured: Long? = null) {
    activity?.runOnUiThread {
      if(id!="monitor" && id!=captureId && type!="error")return@runOnUiThread
      extra.put("id",id).put("type",type)
      if(captured!=null)extra.put("ageMs",(SystemClock.elapsedRealtimeNanos()-captured)/1000000.0)
      webView?.evaluateJavascript("window.dispatchEvent(new CustomEvent('voxstage-native-microphone',{detail:$extra}))",null)
    }
  }

  private fun hasPermission() = activity?.checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED

  private fun requestPermission() {
    val host=activity ?: return
    host.runOnUiThread { ActivityCompat.requestPermissions(host,arrayOf(Manifest.permission.RECORD_AUDIO),PERMISSION) }
  }

  fun permissionResult(requestCode: Int, granted: Boolean) {
    if(requestCode!=PERMISSION)return
    val id=pendingCapture
    pendingCapture=null
    if(granted) { if(id!=null)captureId=id;refresh() }
    else {
      if(id!=null)emit(id,"error",JSONObject().put("message","Permissão de microfone negada. Libere-a nas configurações do Android."))
      if(monitorEnabled){monitorEnabled=false;emit("monitor","error",JSONObject().put("message","Permissão de microfone negada."))}
    }
  }

  @Synchronized private fun startCapture(id: String) {
    captureId=null
    if(!hasPermission()){pendingCapture=id;requestPermission();return}
    captureId=id
    refresh()
  }

  @Synchronized private fun setMonitor(enabled: Boolean, volume: Float, reverb: Float, delay: Float, presenceDb: Float) {
    monitorVolume=volume.coerceIn(0f,1.5f);monitorReverb=reverb.coerceIn(0f,1f);monitorDelay=delay.coerceIn(0f,1f);monitorPresenceDb=presenceDb.coerceIn(-6f,9f)
    if(enabled && !hasPermission()){monitorEnabled=true;requestPermission();return}
    val changed=enabled!=monitorEnabled
    monitorEnabled=enabled
    if(changed)refresh()
  }

  /** Starts or stops the capture thread to match the active consumers. */
  @Synchronized private fun refresh(restart: Boolean = false) {
    val wanted=(captureId!=null || monitorEnabled) && hasPermission()
    if(!wanted || restart){ generation.incrementAndGet();try { recorder?.stop() } catch(_:Exception) {};running=false }
    if(wanted && !running)run()
  }

  @Volatile private var monitorTrackOpen = false

  private fun run() {
    val token=generation.get()
    running=true
    Thread({
      var input: AudioRecord? = null
      var output: AudioTrack? = null
      try {
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO)
        val minimum=AudioRecord.getMinBufferSize(RATE,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT)
        require(minimum>0) { "Microfone indisponível neste aparelho." }
        // VOICE_PERFORMANCE (Android 10+) is the source meant for karaoke/live
        // monitoring: low latency, no echo cancellation or noise gate.
        val source=if(Build.VERSION.SDK_INT>=29)MediaRecorder.AudioSource.VOICE_PERFORMANCE else MediaRecorder.AudioSource.MIC
        val current=AudioRecord(source,RATE,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,maxOf(minimum,1920))
        input=current
        require(current.state==AudioRecord.STATE_INITIALIZED) { "Não consegui abrir o microfone." }
        synchronized(this) { if(token!=generation.get())return@Thread;recorder=current;current.startRecording() }
        captureId?.let { emit(it,"ready",JSONObject().put("sampleRate",16000)) }
        val block=ShortArray(240) // 5 ms
        val scoring=ShortArray(1024);var scoringFill=0;var decimate=0;var accumulator=0
        val effects=VoiceEffects(RATE)
        val outBlock=ShortArray(block.size)
        var announcedFor: String?=captureId
        while(token==generation.get()) {
          val read=current.read(block,0,block.size,AudioRecord.READ_BLOCKING)
          check(read>0) { "Microfone interrompido." }
          // ---- voice return
          if(monitorEnabled) {
            if(output==null){output=openTrack();monitorTrackOpen=output!=null;if(output!=null)emit("monitor","ready")}
            val track=output
            if(track!=null){
              effects.process(block,outBlock,read,monitorVolume,monitorReverb,monitorDelay,monitorPresenceDb)
              track.write(outBlock,0,read,AudioTrack.WRITE_NON_BLOCKING)
            }
          } else if(output!=null){ output.pause();output.flush();output.release();output=null;monitorTrackOpen=false;effects.reset() }
          // ---- scoring frames (48 kHz → 16 kHz average decimation)
          val id=captureId
          if(id!=null) {
            if(id!=announcedFor){announcedFor=id;scoringFill=0;emit(id,"ready",JSONObject().put("sampleRate",16000))}
            for(i in 0 until read){
              accumulator+=block[i];decimate++
              if(decimate==3){scoring[scoringFill++]=(accumulator/3).toShort();accumulator=0;decimate=0
                if(scoringFill==scoring.size){
                  val captured=SystemClock.elapsedRealtimeNanos()-32000000L
                  val bytes=ByteArray(scoring.size*2)
                  scoring.forEachIndexed { index,value -> bytes[index*2]=value.toByte();bytes[index*2+1]=(value.toInt() shr 8).toByte() }
                  emit(id,"frame",JSONObject().put("sampleRate",16000).put("pcm",Base64.encodeToString(bytes,Base64.NO_WRAP)),captured)
                  scoringFill=0
                }
              }
            }
          }
          if(captureId==null && !monitorEnabled)break
        }
      } catch(error: Exception) {
        if(token!=generation.get())return@Thread // stopped on purpose
        val message=JSONObject().put("message",error.message ?: "Microfone indisponível.")
        captureId?.let { emit(it,"error",message) }
        if(monitorEnabled){monitorEnabled=false;emit("monitor","error",JSONObject().put("message",error.message ?: "Microfone indisponível."))}
      } finally {
        synchronized(this) { if(recorder===input)recorder=null;if(token==generation.get())running=false }
        try { input?.stop() } catch(_:Exception) {};input?.release()
        try { output?.stop() } catch(_:Exception) {};output?.release();monitorTrackOpen=false
      }
    },"voxstage-microphone").start()
  }

  private fun openTrack(): AudioTrack? = try {
    val minimum=AudioTrack.getMinBufferSize(RATE,AudioFormat.CHANNEL_OUT_MONO,AudioFormat.ENCODING_PCM_16BIT)
    val builder=AudioTrack.Builder()
      .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
      .setAudioFormat(AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
      .setBufferSizeInBytes(maxOf(minimum,1920))
      .setTransferMode(AudioTrack.MODE_STREAM)
    if(Build.VERSION.SDK_INT>=26)builder.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
    builder.build().also { it.play() }
  } catch(_: Exception) { null }

  @Synchronized fun stop() { captureId=null;pendingCapture=null;refresh() }
  fun stopAll() { captureId=null;pendingCapture=null;monitorEnabled=false;refresh() }
  fun background() {
    if(recorder!=null){webView?.evaluateJavascript("window.dispatchEvent(new Event('voxstage-microphone-background'))",null);stopAll()}
  }
  fun detach() { stopAll();activity=null;webView=null }

  private class Bridge {
    @JavascriptInterface fun start(id: String) { if(id.matches(Regex("[a-zA-Z0-9-]{1,80}")))VoxStageMicrophone.startCapture(id) }
    @JavascriptInterface fun stop() = VoxStageMicrophone.stop()
    /** Voice return driven by vocal-fx.js: volume 0–1.5, reverb/delay sends 0–1, presence in dB. */
    @JavascriptInterface fun monitorFx(enabled: Boolean, volume: Float, reverb: Float, delay: Float, presenceDb: Float) =
      VoxStageMicrophone.setMonitor(enabled,volume,reverb,delay,presenceDb)
    /** Older single-control form. */
    @JavascriptInterface fun monitor(enabled: Boolean, volume: Float, echo: Float) = VoxStageMicrophone.setMonitor(enabled,volume,echo,echo*0.5f,3.5f)
  }
}

/**
 * Native port of willzmkv's vocal-fx.js chain (Web Audio on desktop), mono, allocation-free:
 * high-pass 85 Hz → presence peak 3.2 kHz → compressor (−22 dB, 3.5:1) →
 * dry + reverb send + filtered 145 ms delay (feedback 0.24, low-pass 3.4 kHz) → limiter.
 */
private class VoiceEffects(private val rate: Int) {
  // Delay line (145 ms) with low-passed feedback, like delayNode → delayFilter → delayFeedback.
  private val delayLine=FloatArray(rate*145/1000);private var delayPos=0;private var delayLp=0f
  // Stereo-concert reverb approximated by a Schroeder network (~2.2 s tail).
  private val combs=intArrayOf(1557,1617,1491,1422,1277,1356).map { Comb(it*rate/44100) }
  private val allpasses=intArrayOf(556,441,341).map { Allpass(it*rate/44100) }
  private var hpX=0f;private var hpY=0f
  private val hpA=(1.0/(1.0+2*Math.PI*85.0/rate)).toFloat()
  private var envelope=0f;private var gain=1f;private var gate=0f
  private var presenceDb=Float.NaN
  private var b0=1f;private var b1=0f;private var b2=0f;private var a1=0f;private var a2=0f
  private var x1=0f;private var x2=0f;private var y1=0f;private var y2=0f

  fun reset(){ delayLine.fill(0f);delayLp=0f;combs.forEach { it.reset() };allpasses.forEach { it.reset() };hpX=0f;hpY=0f;envelope=0f;gain=1f;x1=0f;x2=0f;y1=0f;y2=0f }

  /** RBJ peaking EQ at 3.2 kHz, Q 1.1 (vocal-fx presenceEQ). */
  private fun setPresence(db: Float) {
    if(db==presenceDb)return
    presenceDb=db
    val a=Math.pow(10.0,db/40.0);val w=2*Math.PI*3200.0/rate;val alpha=Math.sin(w)/(2*1.1);val cw=Math.cos(w)
    val a0=1+alpha/a
    b0=((1+alpha*a)/a0).toFloat();b1=(-2*cw/a0).toFloat();b2=((1-alpha*a)/a0).toFloat()
    a1=(-2*cw/a0).toFloat();a2=((1-alpha/a)/a0).toFloat()
  }

  fun process(input: ShortArray, output: ShortArray, count: Int, volume: Float, reverb: Float, delay: Float, presence: Float) {
    setPresence(presence)
    val attack=Math.exp(-1.0/(0.005*rate)).toFloat();val release=Math.exp(-1.0/(0.18*rate)).toFloat()
    val lpCoef=(1-Math.exp(-2*Math.PI*3400.0/rate)).toFloat()
    for(i in 0 until count){
      var x=input[i]/32768f
      // Gentle gate: room hiss must not loop through the speakers in silences.
      gate=if(abs(x)>0.01f)1f else gate*0.9996f
      x*=gate
      // High-pass 85 Hz (cuts rumble and breath pops).
      val hp=hpA*(hpY+x-hpX);hpX=x;hpY=hp
      // Presence.
      val eq=b0*hp+b1*x1+b2*x2-a1*y1-a2*y2;x2=x1;x1=hp;y2=y1;y1=eq
      // Compressor: threshold −22 dB (0.079), ratio 3.5.
      val level=abs(eq);envelope=if(level>envelope)attack*envelope+(1-attack)*level else release*envelope+(1-release)*level
      val target=if(envelope>0.079f)Math.pow((envelope/0.079f).toDouble(),1.0/3.5-1.0).toFloat() else 1f
      gain+= (target-gain)*0.01f
      val voice=eq*gain*1.25f
      // Delay send with low-passed feedback.
      val delayed=delayLine[delayPos];delayLp+=(delayed-delayLp)*lpCoef
      delayLine[delayPos]=voice*delay+delayLp*0.24f;delayPos=(delayPos+1)%delayLine.size
      // Reverb send.
      var wet=0f;val send=voice*reverb;for(comb in combs)wet+=comb.process(send)
      wet*=0.2f;for(ap in allpasses)wet=ap.process(wet)
      val mixed=(voice+wet*0.85f+delayLp*0.75f)*volume
      // Limiter (−1.5 dB ceiling, soft).
      output[i]=(tanh(mixed*1.1f)*0.84f*32767f).toInt().toShort()
    }
  }
  private class Comb(size: Int){ private val b=FloatArray(size);private var p=0;private var last=0f
    fun reset(){b.fill(0f);last=0f}
    fun process(x: Float): Float { val y=b[p];last=y*0.62f+last*0.38f;b[p]=x+last*0.84f;p=(p+1)%b.size;return y } }
  private class Allpass(size: Int){ private val b=FloatArray(size);private var p=0
    fun reset(){b.fill(0f)}
    fun process(x: Float): Float { val bo=b[p];val y=-x+bo;b[p]=x+bo*0.5f;p=(p+1)%b.size;return y } }
}
