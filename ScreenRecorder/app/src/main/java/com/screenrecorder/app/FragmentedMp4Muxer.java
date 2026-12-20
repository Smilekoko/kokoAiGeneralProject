package com.screenrecorder.app;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * 零外部依赖的 Fragmented MP4 (fMP4 / CMAF) 流式封装器。
 *
 * <p>核心特性：
 * 1. 收到视频 SPS/PPS（及可选 AAC AudioSpecificConfig）后立即写出 ftyp + moov(mvex) 并 fsync；
 * 2. 录制过程中按关键帧边界（约每 1 秒）将音视频数据打包为独立的 moof + mdat 分片，
 *    每次写出后立即调用 FileChannel.force(false) 刷盘；
 * 3. 设备发生突然断电、强制重启、OTA 重启或进程被杀时，前面所有已刷盘的分片都是
 *    完整、可直接播放的标准 MP4，最多仅损失最后一个不足 1 秒的缓冲片。
 */
public final class FragmentedMp4Muxer {
    private static final int VIDEO_TRACK_ID = 1;
    private static final int AUDIO_TRACK_ID = 2;
    private static final int MOVIE_TIMESCALE = 1000;
    private static final int VIDEO_TIMESCALE = 90000;
    private static final int DEFAULT_VIDEO_FRAME_DURATION_TICKS = VIDEO_TIMESCALE / 30; // 3000
    private static final int DEFAULT_AUDIO_FRAME_DURATION_TICKS = 1024;
    private static final long MIN_FRAGMENT_DURATION_US = 900_000L;   // 正常 ~1s 关键帧即落盘
    private static final long MAX_FRAGMENT_DURATION_US = 2_000_000L; // 兜底：若编码器未出关键帧，最多 2s 强制落盘

    private static final int FLAG_VIDEO_KEYFRAME = 0x02000000;
    private static final int FLAG_VIDEO_NON_KEYFRAME = 0x01010000;

    private final File outputFile;
    private final int videoWidth;
    private final int videoHeight;
    private final boolean expectAudio;
    private final int audioSampleRate;
    private final int audioChannelCount;
    private final int audioBitrate;

    private final Object lock = new Object();
    private FileOutputStream fos;
    private FileChannel channel;

    private byte[] sps;
    private byte[] pps;
    private byte[] audioSpecificConfig;

    private boolean initWritten = false;
    private boolean closed = false;
    private int sequenceNumber = 1;
    private int fragmentsFlushed = 0;

    private long firstVideoPtsUs = -1L;
    private long firstAudioPtsUs = -1L;
    private long videoBaseDecodeTimeTicks = 0L;
    private long audioBaseDecodeTimeTicks = 0L;

    private final List<Sample> pendingVideoSamples = new ArrayList<>();
    private final List<Sample> pendingAudioSamples = new ArrayList<>();
    private long fragmentStartVideoPtsUs = -1L;

    private static final class Sample {
        final byte[] data;
        final long ptsUs;
        final boolean isKeyFrame;

        Sample(byte[] data, long ptsUs, boolean isKeyFrame) {
            this.data = data;
            this.ptsUs = ptsUs;
            this.isKeyFrame = isKeyFrame;
        }
    }

    public FragmentedMp4Muxer(
            File outputFile,
            int videoWidth,
            int videoHeight,
            boolean expectAudio,
            int audioSampleRate,
            int audioChannelCount,
            int audioBitrate
    ) throws IOException {
        this.outputFile = outputFile;
        this.videoWidth = videoWidth;
        this.videoHeight = videoHeight;
        this.expectAudio = expectAudio;
        this.audioSampleRate = audioSampleRate > 0 ? audioSampleRate : 44100;
        this.audioChannelCount = audioChannelCount > 0 ? audioChannelCount : 1;
        this.audioBitrate = audioBitrate > 0 ? audioBitrate : 128000;
        this.fos = new FileOutputStream(outputFile);
        this.channel = fos.getChannel();
    }

    /** 设置视频 SPS/PPS（支持传入带 Annex-B 起始码或裸 NAL 数据，也支持单个 buffer 合并 SPS+PPS）。 */
    public void setVideoConfig(byte[] csd0, byte[] csd1) throws IOException {
        synchronized (lock) {
            if (closed) return;
            extractSpsPps(csd0);
            extractSpsPps(csd1);
            tryWriteInitSegmentLocked();
        }
    }

    /** 设置音频 AAC AudioSpecificConfig（来自音频 MediaCodec 的 csd-0）。 */
    public void setAudioConfig(byte[] asc) throws IOException {
        synchronized (lock) {
            if (closed || !expectAudio || asc == null || asc.length == 0) return;
            this.audioSpecificConfig = Arrays.copyOf(asc, asc.length);
            tryWriteInitSegmentLocked();
        }
    }

    /** 写入一帧视频编码输出（支持 Annex-B 格式，内部自动转为 AVCC 4 字节长度前缀）。 */
    public void writeVideoSample(byte[] rawData, long ptsUs, boolean isKeyFrame) throws IOException {
        synchronized (lock) {
            if (closed || rawData == null || rawData.length == 0) return;

            if (sps == null || pps == null) {
                extractSpsPps(rawData);
            }
            byte[] avccData = convertAnnexBToAvcc(rawData);
            if (avccData == null || avccData.length == 0) return;

            if (!initWritten) {
                tryWriteInitSegmentLocked();
            }

            if (firstVideoPtsUs < 0L) {
                firstVideoPtsUs = ptsUs;
                if (firstAudioPtsUs < 0L) {
                    firstAudioPtsUs = ptsUs;
                }
            }
            long relPtsUs = Math.max(0L, ptsUs - firstVideoPtsUs);

            if (initWritten && !pendingVideoSamples.isEmpty() && fragmentStartVideoPtsUs >= 0L) {
                long fragDurUs = relPtsUs - fragmentStartVideoPtsUs;
                boolean shouldFlush = (isKeyFrame && fragDurUs >= MIN_FRAGMENT_DURATION_US)
                        || (fragDurUs >= MAX_FRAGMENT_DURATION_US);
                if (shouldFlush) {
                    flushFragmentLocked(relPtsUs, false);
                }
            }

            if (pendingVideoSamples.isEmpty()) {
                fragmentStartVideoPtsUs = relPtsUs;
            }
            pendingVideoSamples.add(new Sample(avccData, relPtsUs, isKeyFrame));

            if (!initWritten && sps != null && pps != null && expectAudio
                    && (relPtsUs - fragmentStartVideoPtsUs) >= 1_500_000L) {
                this.audioSpecificConfig = buildFallbackAacAsc(audioSampleRate, audioChannelCount);
                tryWriteInitSegmentLocked();
            }
        }
    }

    /** 写入一帧 AAC 音频编码输出（裸 AAC 帧，不含 ADTS 头）。 */
    public void writeAudioSample(byte[] aacData, long ptsUs) throws IOException {
        synchronized (lock) {
            if (closed || !expectAudio || aacData == null || aacData.length == 0) return;
            if (firstAudioPtsUs < 0L) {
                firstAudioPtsUs = firstVideoPtsUs >= 0L ? firstVideoPtsUs : ptsUs;
            }
            long relPtsUs = Math.max(0L, ptsUs - firstAudioPtsUs);
            pendingAudioSamples.add(new Sample(Arrays.copyOf(aacData, aacData.length), relPtsUs, true));
        }
    }

    /** 返回目前已成功刷盘的媒体分片数。 */
    public int getFragmentsFlushed() {
        synchronized (lock) {
            return fragmentsFlushed;
        }
    }

    /** 结束录制：把剩余未满 1 秒的缓冲帧打包写成最后一个分片并强制 fsync，然后关闭文件。 */
    public void finishAndClose() {
        synchronized (lock) {
            if (closed) return;
            try {
                if (!initWritten && sps != null && pps != null) {
                    if (expectAudio && audioSpecificConfig == null) {
                        audioSpecificConfig = buildFallbackAacAsc(audioSampleRate, audioChannelCount);
                    }
                    tryWriteInitSegmentLocked();
                }
                if (initWritten && (!pendingVideoSamples.isEmpty() || !pendingAudioSamples.isEmpty())) {
                    flushFragmentLocked(-1L, true);
                }
            } catch (IOException ignored) {
            } finally {
                closed = true;
                try {
                    if (channel != null && channel.isOpen()) {
                        channel.force(false);
                    }
                } catch (Exception ignored) {
                }
                try {
                    if (fos != null) {
                        fos.close();
                    }
                } catch (Exception ignored) {
                }
                channel = null;
                fos = null;
            }
        }
    }

    private void tryWriteInitSegmentLocked() throws IOException {
        if (initWritten) return;
        if (sps == null || pps == null) return;
        if (expectAudio && audioSpecificConfig == null) return;

        byte[] ftyp = buildFtypBox();
        byte[] moov = buildMoovBox();
        fos.write(ftyp);
        fos.write(moov);
        fos.flush();
        channel.force(false);
        initWritten = true;
    }

    private void flushFragmentLocked(long nextVideoPtsUs, boolean isFinal) throws IOException {
        if (!initWritten) return;

        List<Sample> videoFrames = new ArrayList<>(pendingVideoSamples);
        pendingVideoSamples.clear();
        fragmentStartVideoPtsUs = -1L;

        List<Sample> audioFrames = new ArrayList<>();
        if (expectAudio && !pendingAudioSamples.isEmpty()) {
            if (isFinal || nextVideoPtsUs < 0L) {
                audioFrames.addAll(pendingAudioSamples);
                pendingAudioSamples.clear();
            } else {
                int split = 0;
                while (split < pendingAudioSamples.size()
                        && pendingAudioSamples.get(split).ptsUs < nextVideoPtsUs) {
                    split++;
                }
                if (split > 0) {
                    audioFrames.addAll(pendingAudioSamples.subList(0, split));
                    pendingAudioSamples.subList(0, split).clear();
                }
            }
        }

        if (videoFrames.isEmpty() && audioFrames.isEmpty()) {
            return;
        }

        int[] videoDurations = null;
        int videoPayloadBytes = 0;
        long videoSegmentTotalDuration = 0L;
        if (!videoFrames.isEmpty()) {
            int count = videoFrames.size();
            videoDurations = new int[count];
            long currentTick = videoBaseDecodeTimeTicks;
            for (int i = 0; i < count; i++) {
                videoPayloadBytes += videoFrames.get(i).data.length;
                long nextTick;
                if (i + 1 < count) {
                    nextTick = usToTicks(videoFrames.get(i + 1).ptsUs, VIDEO_TIMESCALE);
                } else if (nextVideoPtsUs >= 0L) {
                    nextTick = usToTicks(nextVideoPtsUs, VIDEO_TIMESCALE);
                } else {
                    nextTick = currentTick + DEFAULT_VIDEO_FRAME_DURATION_TICKS;
                }
                long dur = nextTick - currentTick;
                if (dur <= 0L) {
                    dur = Math.max(1L, DEFAULT_VIDEO_FRAME_DURATION_TICKS / 3);
                } else if (dur > VIDEO_TIMESCALE * 5L) {
                    dur = VIDEO_TIMESCALE * 5L;
                }
                videoDurations[i] = (int) dur;
                currentTick += dur;
                videoSegmentTotalDuration += dur;
            }
        }

        int[] audioDurations = null;
        int audioPayloadBytes = 0;
        long audioSegmentTotalDuration = 0L;
        if (!audioFrames.isEmpty()) {
            int count = audioFrames.size();
            audioDurations = new int[count];
            for (int i = 0; i < count; i++) {
                audioPayloadBytes += audioFrames.get(i).data.length;
                audioDurations[i] = DEFAULT_AUDIO_FRAME_DURATION_TICKS;
                audioSegmentTotalDuration += DEFAULT_AUDIO_FRAME_DURATION_TICKS;
            }
        }

        int seq = sequenceNumber++;
        byte[] dummyMoof = buildMoofBox(
                seq,
                videoFrames, videoDurations, videoBaseDecodeTimeTicks, 0,
                audioFrames, audioDurations, audioBaseDecodeTimeTicks, 0
        );
        int moofSize = dummyMoof.length;
        int videoDataOffset = moofSize + 8;
        int audioDataOffset = moofSize + 8 + videoPayloadBytes;

        byte[] moof = buildMoofBox(
                seq,
                videoFrames, videoDurations, videoBaseDecodeTimeTicks, videoDataOffset,
                audioFrames, audioDurations, audioBaseDecodeTimeTicks, audioDataOffset
        );

        int mdatSize = 8 + videoPayloadBytes + audioPayloadBytes;
        ByteBuffer mdatHeader = ByteBuffer.allocate(8);
        mdatHeader.putInt(mdatSize);
        mdatHeader.put((byte) 'm').put((byte) 'd').put((byte) 'a').put((byte) 't');

        fos.write(moof);
        fos.write(mdatHeader.array());
        for (Sample s : videoFrames) {
            fos.write(s.data);
        }
        for (Sample s : audioFrames) {
            fos.write(s.data);
        }
        fos.flush();
        channel.force(false);

        videoBaseDecodeTimeTicks += videoSegmentTotalDuration;
        audioBaseDecodeTimeTicks += audioSegmentTotalDuration;
        fragmentsFlushed++;
    }

    // ==================== Init Segment Boxes ====================

    private byte[] buildFtypBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        writeFourCC(out, "isom");
        out.writeInt(512);
        writeFourCC(out, "isom");
        writeFourCC(out, "iso6");
        writeFourCC(out, "mp41");
        writeFourCC(out, "avc1");
        return wrapBox("ftyp", body.toByteArray());
    }

    private byte[] buildMoovBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(buildMvhdBox());
        body.write(buildVideoTrakBox());
        if (expectAudio && audioSpecificConfig != null) {
            body.write(buildAudioTrakBox());
        }
        body.write(buildMvexBox());
        return wrapBox("moov", body.toByteArray());
    }

    private byte[] buildMvhdBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(MOVIE_TIMESCALE);
        out.writeInt(0);
        out.writeInt(0x00010000);
        out.writeShort(0x0100);
        out.writeShort(0);
        out.writeInt(0);
        out.writeInt(0);
        writeUnityMatrix(out);
        for (int i = 0; i < 6; i++) out.writeInt(0);
        out.writeInt((expectAudio && audioSpecificConfig != null) ? 3 : 2);
        return wrapBox("mvhd", body.toByteArray());
    }

    private byte[] buildVideoTrakBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(buildTkhdBox(VIDEO_TRACK_ID, false, videoWidth, videoHeight));
        body.write(buildVideoMdiaBox());
        return wrapBox("trak", body.toByteArray());
    }

    private byte[] buildAudioTrakBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(buildTkhdBox(AUDIO_TRACK_ID, true, 0, 0));
        body.write(buildAudioMdiaBox());
        return wrapBox("trak", body.toByteArray());
    }

    private byte[] buildTkhdBox(int trackId, boolean isAudio, int width, int height) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        out.writeInt(0x00000003);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(trackId);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(0);
        out.writeShort(0);
        out.writeShort(0);
        out.writeShort(isAudio ? 0x0100 : 0);
        out.writeShort(0);
        writeUnityMatrix(out);
        out.writeInt(width << 16);
        out.writeInt(height << 16);
        return wrapBox("tkhd", body.toByteArray());
    }

    private byte[] buildVideoMdiaBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(buildMdhdBox(VIDEO_TIMESCALE));
        body.write(buildHdlrBox("vide", "VideoHandler"));
        body.write(buildVideoMinfBox());
        return wrapBox("mdia", body.toByteArray());
    }

    private byte[] buildAudioMdiaBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(buildMdhdBox(audioSampleRate));
        body.write(buildHdlrBox("soun", "SoundHandler"));
        body.write(buildAudioMinfBox());
        return wrapBox("mdia", body.toByteArray());
    }

    private byte[] buildMdhdBox(int timescale) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(timescale);
        out.writeInt(0);
        out.writeShort(0x55C4);
        out.writeShort(0);
        return wrapBox("mdhd", body.toByteArray());
    }

    private byte[] buildHdlrBox(String handlerType, String name) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        out.writeInt(0);
        out.writeInt(0);
        writeFourCC(out, handlerType);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(0);
        out.write(name.getBytes(StandardCharsets.UTF_8));
        out.writeByte(0);
        return wrapBox("hdlr", body.toByteArray());
    }

    private byte[] buildVideoMinfBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(buildVmhdBox());
        body.write(buildDinfBox());
        body.write(buildStblBox(buildAvc1SampleEntry()));
        return wrapBox("minf", body.toByteArray());
    }

    private byte[] buildAudioMinfBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(buildSmhdBox());
        body.write(buildDinfBox());
        body.write(buildStblBox(buildMp4aSampleEntry()));
        return wrapBox("minf", body.toByteArray());
    }

    private byte[] buildVmhdBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        out.writeInt(0x00000001);
        out.writeShort(0);
        out.writeShort(0);
        out.writeShort(0);
        out.writeShort(0);
        return wrapBox("vmhd", body.toByteArray());
    }

    private byte[] buildSmhdBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        out.writeInt(0);
        out.writeShort(0);
        out.writeShort(0);
        return wrapBox("smhd", body.toByteArray());
    }

    private byte[] buildDinfBox() throws IOException {
        ByteArrayOutputStream urlBody = new ByteArrayOutputStream();
        new DataOutputStream(urlBody).writeInt(0x00000001);
        byte[] urlBox = wrapBox("url ", urlBody.toByteArray());

        ByteArrayOutputStream drefBody = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(drefBody);
        out.writeInt(0);
        out.writeInt(1);
        drefBody.write(urlBox);
        return wrapBox("dinf", wrapBox("dref", drefBody.toByteArray()));
    }

    private byte[] buildStblBox(byte[] sampleEntry) throws IOException {
        ByteArrayOutputStream stsdBody = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(stsdBody);
        out.writeInt(0);
        out.writeInt(1);
        stsdBody.write(sampleEntry);
        byte[] stsd = wrapBox("stsd", stsdBody.toByteArray());

        ByteArrayOutputStream stbl = new ByteArrayOutputStream();
        stbl.write(stsd);
        stbl.write(buildEmptyFullBox("stts", 8));
        stbl.write(buildEmptyFullBox("stsc", 8));
        stbl.write(buildEmptyFullBox("stsz", 12));
        stbl.write(buildEmptyFullBox("stco", 8));
        return wrapBox("stbl", stbl.toByteArray());
    }

    private byte[] buildEmptyFullBox(String type, int zeroBytes) throws IOException {
        return wrapBox(type, new byte[zeroBytes]);
    }

    private byte[] buildAvc1SampleEntry() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        out.write(new byte[6]);
        out.writeShort(1);
        out.writeShort(0);
        out.writeShort(0);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(0);
        out.writeShort(videoWidth);
        out.writeShort(videoHeight);
        out.writeInt(0x00480000);
        out.writeInt(0x00480000);
        out.writeInt(0);
        out.writeShort(1);
        out.write(new byte[32]);
        out.writeShort(0x0018);
        out.writeShort(-1);
        body.write(buildAvcCBox());
        return wrapBox("avc1", body.toByteArray());
    }

    private byte[] buildAvcCBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        int profileIdc = sps.length > 1 ? (sps[1] & 0xFF) : 66;
        int profileCompat = sps.length > 2 ? (sps[2] & 0xFF) : 0;
        int levelIdc = sps.length > 3 ? (sps[3] & 0xFF) : 31;

        out.writeByte(1);
        out.writeByte(profileIdc);
        out.writeByte(profileCompat);
        out.writeByte(levelIdc);
        out.writeByte(0xFF);
        out.writeByte(0xE1);
        out.writeShort(sps.length);
        out.write(sps);
        out.writeByte(1);
        out.writeShort(pps.length);
        out.write(pps);
        return wrapBox("avcC", body.toByteArray());
    }

    private byte[] buildMp4aSampleEntry() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        out.write(new byte[6]);
        out.writeShort(1);
        out.writeInt(0);
        out.writeInt(0);
        out.writeShort(audioChannelCount);
        out.writeShort(16);
        out.writeShort(0);
        out.writeShort(0);
        out.writeInt(audioSampleRate << 16);
        body.write(buildEsdsBox());
        return wrapBox("mp4a", body.toByteArray());
    }

    private byte[] buildEsdsBox() throws IOException {
        ByteArrayOutputStream decSpecInfo = new ByteArrayOutputStream();
        decSpecInfo.write(0x05);
        writeDescriptorLength(decSpecInfo, audioSpecificConfig.length);
        decSpecInfo.write(audioSpecificConfig);

        ByteArrayOutputStream decCfgContent = new ByteArrayOutputStream();
        DataOutputStream dOut = new DataOutputStream(decCfgContent);
        dOut.writeByte(0x40);
        dOut.writeByte(0x15);
        dOut.writeByte(0);
        dOut.writeByte(0);
        dOut.writeByte(0);
        dOut.writeInt(audioBitrate);
        dOut.writeInt(audioBitrate);
        decCfgContent.write(decSpecInfo.toByteArray());

        ByteArrayOutputStream decCfg = new ByteArrayOutputStream();
        decCfg.write(0x04);
        writeDescriptorLength(decCfg, decCfgContent.size());
        decCfg.write(decCfgContent.toByteArray());

        byte[] slCfg = new byte[]{0x06, 0x01, 0x02};

        ByteArrayOutputStream esContent = new ByteArrayOutputStream();
        DataOutputStream eOut = new DataOutputStream(esContent);
        eOut.writeShort(AUDIO_TRACK_ID);
        eOut.writeByte(0x00);
        esContent.write(decCfg.toByteArray());
        esContent.write(slCfg);

        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        out.writeInt(0);
        body.write(0x03);
        writeDescriptorLength(body, esContent.size());
        body.write(esContent.toByteArray());
        return wrapBox("esds", body.toByteArray());
    }

    private byte[] buildMvexBox() throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(buildTrexBox(VIDEO_TRACK_ID, DEFAULT_VIDEO_FRAME_DURATION_TICKS, FLAG_VIDEO_NON_KEYFRAME));
        if (expectAudio && audioSpecificConfig != null) {
            body.write(buildTrexBox(AUDIO_TRACK_ID, DEFAULT_AUDIO_FRAME_DURATION_TICKS, FLAG_VIDEO_KEYFRAME));
        }
        return wrapBox("mvex", body.toByteArray());
    }

    private byte[] buildTrexBox(int trackId, int defaultDuration, int defaultFlags) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        out.writeInt(0);
        out.writeInt(trackId);
        out.writeInt(1);
        out.writeInt(defaultDuration);
        out.writeInt(0);
        out.writeInt(defaultFlags);
        return wrapBox("trex", body.toByteArray());
    }

    // ==================== Fragment Boxes (moof) ====================

    private byte[] buildMoofBox(
            int seqNum,
            List<Sample> videoFrames, int[] videoDurations, long videoBaseTime, int videoDataOffset,
            List<Sample> audioFrames, int[] audioDurations, long audioBaseTime, int audioDataOffset
    ) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(buildMfhdBox(seqNum));
        if (videoFrames != null && !videoFrames.isEmpty()) {
            body.write(buildTrafBox(VIDEO_TRACK_ID, videoBaseTime, videoFrames, videoDurations, videoDataOffset, true));
        }
        if (audioFrames != null && !audioFrames.isEmpty()) {
            body.write(buildTrafBox(AUDIO_TRACK_ID, audioBaseTime, audioFrames, audioDurations, audioDataOffset, false));
        }
        return wrapBox("moof", body.toByteArray());
    }

    private byte[] buildMfhdBox(int seqNum) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(body);
        out.writeInt(0);
        out.writeInt(seqNum);
        return wrapBox("mfhd", body.toByteArray());
    }

    private byte[] buildTrafBox(
            int trackId,
            long baseDecodeTime,
            List<Sample> frames,
            int[] durations,
            int dataOffset,
            boolean includeSampleFlags
    ) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();

        ByteArrayOutputStream tfhd = new ByteArrayOutputStream();
        DataOutputStream tfhdOut = new DataOutputStream(tfhd);
        tfhdOut.writeInt(0x00020000);
        tfhdOut.writeInt(trackId);
        body.write(wrapBox("tfhd", tfhd.toByteArray()));

        ByteArrayOutputStream tfdt = new ByteArrayOutputStream();
        DataOutputStream tfdtOut = new DataOutputStream(tfdt);
        tfdtOut.writeInt(0x01000000);
        tfdtOut.writeLong(baseDecodeTime);
        body.write(wrapBox("tfdt", tfdt.toByteArray()));

        int trunFlags = includeSampleFlags ? 0x00000701 : 0x00000301;
        ByteArrayOutputStream trun = new ByteArrayOutputStream();
        DataOutputStream trunOut = new DataOutputStream(trun);
        trunOut.writeInt(trunFlags);
        trunOut.writeInt(frames.size());
        trunOut.writeInt(dataOffset);
        for (int i = 0; i < frames.size(); i++) {
            Sample s = frames.get(i);
            trunOut.writeInt(durations[i]);
            trunOut.writeInt(s.data.length);
            if (includeSampleFlags) {
                trunOut.writeInt(s.isKeyFrame ? FLAG_VIDEO_KEYFRAME : FLAG_VIDEO_NON_KEYFRAME);
            }
        }
        body.write(wrapBox("trun", trun.toByteArray()));

        return wrapBox("traf", body.toByteArray());
    }

    // ==================== NAL & Helper Utilities ====================

    private void extractSpsPps(byte[] data) {
        if (data == null || data.length == 0) return;
        List<byte[]> nals = splitAnnexBNals(data);
        for (byte[] nal : nals) {
            if (nal.length == 0) continue;
            int nalType = nal[0] & 0x1F;
            if (nalType == 7 && sps == null) {
                sps = nal;
            } else if (nalType == 8 && pps == null) {
                pps = nal;
            }
        }
    }

    private static byte[] convertAnnexBToAvcc(byte[] raw) {
        List<byte[]> nals = splitAnnexBNals(raw);
        if (nals.isEmpty()) return null;
        int total = 0;
        for (byte[] nal : nals) {
            if (nal.length > 0) {
                total += 4 + nal.length;
            }
        }
        if (total == 0) return null;
        ByteBuffer buf = ByteBuffer.allocate(total);
        for (byte[] nal : nals) {
            if (nal.length == 0) continue;
            buf.putInt(nal.length);
            buf.put(nal);
        }
        return buf.array();
    }

    private static List<byte[]> splitAnnexBNals(byte[] data) {
        List<byte[]> result = new ArrayList<>();
        int len = data.length;
        int pos = findStartCode(data, 0, len);
        if (pos < 0) {
            result.add(Arrays.copyOf(data, len));
            return result;
        }
        while (pos >= 0 && pos < len) {
            int scLen = (pos + 3 < len && data[pos] == 0 && data[pos + 1] == 0
                    && data[pos + 2] == 0 && data[pos + 3] == 1) ? 4 : 3;
            int nalStart = pos + scLen;
            int next = findStartCode(data, nalStart, len);
            int nalEnd = next >= 0 ? next : len;
            if (nalEnd > nalStart) {
                result.add(Arrays.copyOfRange(data, nalStart, nalEnd));
            }
            pos = next;
        }
        return result;
    }

    private static int findStartCode(byte[] data, int from, int len) {
        for (int i = from; i + 2 < len; i++) {
            if (data[i] == 0 && data[i + 1] == 0) {
                if (data[i + 2] == 1) {
                    return i;
                }
                if (i + 3 < len && data[i + 2] == 0 && data[i + 3] == 1) {
                    return i;
                }
            }
        }
        return -1;
    }

    private static byte[] buildFallbackAacAsc(int sampleRate, int channels) {
        int freqIdx = 4;
        int[] table = {96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000};
        for (int i = 0; i < table.length; i++) {
            if (table[i] == sampleRate) {
                freqIdx = i;
                break;
            }
        }
        int audioObjectType = 2;
        int b0 = (audioObjectType << 3) | (freqIdx >> 1);
        int b1 = ((freqIdx & 1) << 7) | ((channels & 0x0F) << 3);
        return new byte[]{(byte) b0, (byte) b1};
    }

    private static long usToTicks(long us, int timescale) {
        return (us * timescale) / 1_000_000L;
    }

    private static byte[] wrapBox(String type, byte[] payload) throws IOException {
        ByteBuffer buf = ByteBuffer.allocate(8 + payload.length);
        buf.putInt(8 + payload.length);
        buf.put(type.getBytes(StandardCharsets.US_ASCII), 0, 4);
        buf.put(payload);
        return buf.array();
    }

    private static void writeFourCC(DataOutputStream out, String fourcc) throws IOException {
        out.write(fourcc.getBytes(StandardCharsets.US_ASCII), 0, 4);
    }

    private static void writeUnityMatrix(DataOutputStream out) throws IOException {
        out.writeInt(0x00010000);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(0x00010000);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(0);
        out.writeInt(0x40000000);
    }

    private static void writeDescriptorLength(ByteArrayOutputStream out, int length) {
        if (length < 0x80) {
            out.write(length);
        } else {
            out.write(((length >> 7) & 0x7F) | 0x80);
            out.write(length & 0x7F);
        }
    }

    /**
     * 校验并修复异常断电残留的 fMP4 文件尾部：
     * 顺序扫描顶层 Box（ftyp / moov / moof / mdat），保留所有成对闭合的完整分片，
     * 若末尾存在因突然断电只写了一半的 moof 或 mdat，则精确截断到最后一个完整 (moof+mdat) 分片末尾。
     *
     * @return true 表示文件包含合法的 ftyp + moov 且至少有 1 个完整媒体分片，可直接播放。
     */
    public static boolean validateAndRepairTail(File file) {
        if (file == null || !file.exists() || file.length() < 32) {
            return false;
        }
        try (RandomAccessFile raf = new RandomAccessFile(file, "rw")) {
            long fileLen = raf.length();
            long pos = 0L;
            boolean hasFtyp = false;
            boolean hasMoov = false;
            boolean pendingMoof = false;
            int completeFragments = 0;
            long lastGoodEnd = 0L;
            byte[] header = new byte[8];

            while (pos + 8 <= fileLen) {
                raf.seek(pos);
                raf.readFully(header);
                long size = ((header[0] & 0xFFL) << 24)
                        | ((header[1] & 0xFFL) << 16)
                        | ((header[2] & 0xFFL) << 8)
                        | (header[3] & 0xFFL);
                String type = new String(header, 4, 4, StandardCharsets.US_ASCII);
                if (size < 8 || pos + size > fileLen) {
                    break;
                }
                long nextPos = pos + size;
                if ("ftyp".equals(type)) {
                    hasFtyp = true;
                } else if ("moov".equals(type)) {
                    hasMoov = true;
                    lastGoodEnd = nextPos;
                } else if ("moof".equals(type)) {
                    pendingMoof = true;
                } else if ("mdat".equals(type)) {
                    if (pendingMoof) {
                        completeFragments++;
                        pendingMoof = false;
                        lastGoodEnd = nextPos;
                    }
                }
                pos = nextPos;
            }

            if (!hasFtyp || !hasMoov || completeFragments <= 0) {
                return false;
            }
            if (lastGoodEnd > 0 && lastGoodEnd < fileLen) {
                raf.setLength(lastGoodEnd);
                raf.getFD().sync();
            }
            return true;
        } catch (IOException e) {
            return false;
        }
    }
}
