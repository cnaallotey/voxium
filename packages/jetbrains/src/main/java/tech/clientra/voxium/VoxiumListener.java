package tech.clientra.voxium;

import com.intellij.util.messages.Topic;

/** Told on the UI thread when what Voxium has to show changed. */
public interface VoxiumListener {
    @Topic.ProjectLevel
    Topic<VoxiumListener> TOPIC = new Topic<>(VoxiumListener.class, Topic.BroadcastDirection.NONE);

    void changed();
}
