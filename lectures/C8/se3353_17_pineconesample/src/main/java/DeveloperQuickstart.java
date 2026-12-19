import com.google.protobuf.Struct;
import com.google.protobuf.Value;
import io.pinecone.clients.Pinecone;
import io.pinecone.clients.Index;
import io.pinecone.proto.DescribeIndexStatsResponse;
import io.pinecone.unsigned_indices_model.QueryResponseWithUnsignedIndices;
import org.openapitools.db_control.client.model.IndexModel;
import org.openapitools.db_control.client.model.DeletionProtection;

import java.util.Arrays;
import java.util.List;

public class DeveloperQuickstart {
    public static void main(String[] args) throws InterruptedException {
        Pinecone pc = new Pinecone.Builder("pcsk_6zDQoZ_43VQ2iGaH65EV6zLnzhiu4KDZdWxVoUoumH9TYLkSygupxCWUZuUYkLBWfm2yjQ").build();

        //Add to the main function:

        String indexName = "quickstart";

        Index index = pc.getIndexConnection(indexName);

        List<Float> values1 = Arrays.asList(1.0f, 1.5f);
        List<Float> values2 = Arrays.asList(2.0f, 1.0f);
        List<Float> values3 = Arrays.asList(0.1f, 3.0f);
        List<Float> values4 = Arrays.asList(1.0f, -2.5f);
        Struct metaData1 = Struct.newBuilder()
                .putFields("genre", Value.newBuilder().setStringValue("drama").build())
                .build();
        Struct metaData2 = Struct.newBuilder()
                .putFields("genre", Value.newBuilder().setStringValue("action").build())
                .build();
        Struct metaData3 = Struct.newBuilder()
                .putFields("genre", Value.newBuilder().setStringValue("drama").build())
                .build();
        Struct metaData4 = Struct.newBuilder()
                .putFields("genre", Value.newBuilder().setStringValue("action").build())
                .build();
        index.upsert("vec1", values1, null, null, metaData1, "ns1");
        index.upsert("vec2", values2, null, null, metaData2, "ns1");
        index.upsert("vec3", values3, null, null, metaData3, "ns1");
        index.upsert("vec4", values4, null, null, metaData4, "ns1");

        // Add to the main function:

        // Wait for the upserted vectors to be indexed
        Thread.sleep(10000);

        DescribeIndexStatsResponse indexStatsResponse = index.describeIndexStats(null);
        System.out.println(indexStatsResponse);

        List<Float> queryVector = Arrays.asList(0.1f, 3.0f);
        Struct filter = Struct.newBuilder()
                .putFields("genre", Value.newBuilder()
                        .setStructValue(Struct.newBuilder()
                                .putFields("$eq", Value.newBuilder()
                                        .setStringValue("action")
                                        .build()))
                        .build())
                .build();

        QueryResponseWithUnsignedIndices queryResponse = index.query(2, queryVector, null, null, null, "ns1", filter, false, true);

        System.out.println(queryResponse);

    }
}